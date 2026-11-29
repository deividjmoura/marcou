import "server-only";
import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import {
  RATE_LIMIT_BUCKET_PATTERN,
  clientAddress,
  rateLimitSubject,
  type RateLimitPolicy,
} from "@/lib/rate-limit";
import { logEvent } from "@/server/log";

/**
 * G2/D9 — aplicação server-side do rate limiting.
 *
 * Decisões explícitas:
 * - **Contador compartilhado no banco.** Serverless não garante memória comum
 *   entre instâncias; um contador em memória daria falsa sensação de proteção.
 * - **Só hash do sujeito é persistido.** HMAC-SHA256 com segredo do servidor:
 *   IP/e-mail nunca chegam em claro ao banco nem aos logs.
 * - **Fail-open documentado.** Se o banco de contadores estiver indisponível,
 *   ou o segredo/credencial não estiver configurada, a ação segue **sem**
 *   limite e o evento é logado (`rate_limit_unavailable`). Um contador fora do
 *   ar não pode derrubar login/reserva; a mitigação é quando a métrica aparece.
 *   Esse comportamento é verificado em `src/server/rate-limit.test.ts`.
 */

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
  /** `true` quando o limite não pôde ser avaliado (fail-open). */
  skipped: boolean;
  reason?: "not_configured" | "missing_subject" | "unavailable";
}

interface RateLimitRow {
  allowed: boolean;
  remaining: number;
  retry_after_seconds: number;
}

const ALLOW: RateLimitDecision = {
  allowed: true,
  retryAfterSeconds: 0,
  skipped: true,
};

function serviceConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return { url, key };
}

/**
 * HMAC-SHA256 hex do sujeito. O segredo dedicado (`RATE_LIMIT_HASH_SECRET`) é
 * opcional: sem ele usamos a service-role key, que nunca sai do servidor e já
 * é necessária para chamar a RPC.
 */
export function hashRateLimitSubject(subject: string, secret: string): string {
  if (!subject || !secret) throw new Error("rate_limit_subject_secret_required");
  return createHmac("sha256", secret).update(subject).digest("hex");
}

/** Lê os cabeçalhos da requisição atual sem quebrar fora de um request scope. */
async function requestAddress(): Promise<string | null> {
  try {
    const incoming = await headers();
    return clientAddress(incoming);
  } catch {
    return null;
  }
}

export interface RateLimitInput {
  /** Identificador estável do ator: e-mail normalizado, id de sessão ou slug. */
  identifier?: string | null;
}

export async function enforceRateLimit(
  policy: RateLimitPolicy,
  input: RateLimitInput = {},
): Promise<RateLimitDecision> {
  if (!RATE_LIMIT_BUCKET_PATTERN.test(policy.bucket)) {
    throw new Error("invalid_rate_limit_policy");
  }

  const config = serviceConfig();
  // Segredo dedicado tem precedência; string vazia conta como ausente.
  const secret = process.env.RATE_LIMIT_HASH_SECRET?.trim() || config?.key;
  if (!config || !secret) {
    logEvent("warn", "rate_limit_unavailable", {
      bucket: policy.bucket,
      reason: "not_configured",
    });
    return { ...ALLOW, reason: "not_configured" };
  }

  const subject = rateLimitSubject({
    address: await requestAddress(),
    identifier: input.identifier,
  });

  if (!subject) {
    logEvent("warn", "rate_limit_unavailable", {
      bucket: policy.bucket,
      reason: "missing_subject",
    });
    return { ...ALLOW, reason: "missing_subject" };
  }

  try {
    const supabase = createClient(config.url, config.key, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });

    const { data, error } = await supabase.rpc("consume_rate_limit", {
      p_bucket: policy.bucket,
      p_subject_hash: hashRateLimitSubject(subject, secret),
      p_limit: policy.limit,
      p_window_seconds: policy.windowSeconds,
    });

    if (error) {
      logEvent("error", "rate_limit_unavailable", {
        bucket: policy.bucket,
        reason: "rpc_error",
        code: error.code,
      });
      return { ...ALLOW, reason: "unavailable" };
    }

    const row = (Array.isArray(data) ? data[0] : data) as RateLimitRow | null;
    if (!row || typeof row.allowed !== "boolean") {
      logEvent("error", "rate_limit_unavailable", {
        bucket: policy.bucket,
        reason: "invalid_response",
      });
      return { ...ALLOW, reason: "unavailable" };
    }

    if (!row.allowed) {
      const retryAfterSeconds = Math.max(1, Number(row.retry_after_seconds) || 1);
      logEvent("warn", "rate_limit_blocked", {
        bucket: policy.bucket,
        limit: policy.limit,
        windowSeconds: policy.windowSeconds,
        retryAfterSeconds,
      });
      return { allowed: false, retryAfterSeconds, skipped: false };
    }

    return {
      allowed: true,
      retryAfterSeconds: Math.max(0, Number(row.retry_after_seconds) || 0),
      skipped: false,
    };
  } catch {
    // Sem PII e sem mensagem bruta: só o nome do evento e o bucket.
    logEvent("error", "rate_limit_unavailable", {
      bucket: policy.bucket,
      reason: "exception",
    });
    return { ...ALLOW, reason: "unavailable" };
  }
}
