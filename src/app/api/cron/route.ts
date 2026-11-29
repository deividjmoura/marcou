import "server-only";
import { createClient } from "@supabase/supabase-js";
import { isCronAuthorized } from "@/server/cron-auth";
import { errorSummary, logEvent } from "@/server/log";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
};

function response(body: unknown, status = 200) {
  return Response.json(body, { status, headers: PRIVATE_HEADERS });
}

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return response({ error: "unauthorized" }, 401);
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    return response({ error: "cron_not_configured" }, 503);
  }

  try {
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });

    // Expiration is owned by PR #128's GitHub Actions workflow. This route
    // exclusively creates reminder events, avoiding competing expiration jobs.
    const reminders = await supabase.rpc("create_booking_reminders", {
      p_within_hours: 24,
    });

    if (reminders.error) {
      // G11: evento estruturado; só o código, nunca a mensagem do banco.
      logEvent("error", "cron_reminders_failed", { code: reminders.error.code });
      return response({ error: "cron_job_failed" }, 500);
    }

    // G2/D9: o mesmo job interno remove janelas antigas do rate limiting.
    // Falha aqui não derruba o job principal (lembretes já foram criados).
    const pruned = await supabase.rpc("prune_rate_limit_buckets", {
      p_retention_seconds: 86400,
    });
    const pruneJob = pruned.error
      ? (() => {
          logEvent("warn", "rate_limit_prune_failed", { code: pruned.error?.code });
          return { status: "failed" as const, deleted: null };
        })()
      : { status: "succeeded" as const, deleted: Number(pruned.data ?? 0) };

    return response({
      ok: true,
      ranAt: new Date().toISOString(),
      jobs: {
        reminders: { status: "succeeded", created: reminders.data ?? 0 },
        rateLimitBuckets: pruneJob,
      },
    });
  } catch (error) {
    // G11: resumo do erro sem mensagem, sem query e sem segredo.
    logEvent("error", "cron_job_failed", errorSummary(error));
    return response({ error: "cron_job_failed" }, 500);
  }
}
