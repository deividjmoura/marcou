import "server-only";
import { createClient } from "@supabase/supabase-js";
import { logEvent } from "@/server/log";

/**
 * ALTO-03 — encerramento transacional de conta e de estabelecimento (LGPD).
 *
 * Opera exclusivamente no servidor com `SUPABASE_SERVICE_ROLE_KEY`, mas a
 * identidade (`userId`) é sempre obtida pela sessão autenticada da requisição
 * (`requireUser` / `supabase.auth.getUser()`) antes de chamar este módulo.
 */

export const ACCOUNT_DELETE_CONFIRMATION = "EXCLUIR MINHA CONTA";
export const PROVIDER_CLOSURE_CONFIRMATION = "ENCERRAR ESTABELECIMENTO";

export class AccountDeletionError extends Error {
  constructor(
    public readonly code:
      | "not_configured"
      | "provider_not_found"
      | "account_not_found"
      | "rpc_failed"
      | "auth_delete_failed",
    message: string,
  ) {
    super(message);
    this.name = "AccountDeletionError";
  }
}

function serviceRoleConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return { url, key };
}

function createAdminClient() {
  const config = serviceRoleConfig();
  if (!config) {
    throw new AccountDeletionError(
      "not_configured",
      "A exclusão automática ainda não está configurada neste ambiente.",
    );
  }
  return createClient(config.url, config.key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

function normalizePaths(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<string>();
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      unique.add(item.trim());
    }
  }
  return [...unique];
}

async function removeStorageBatch(
  admin: ReturnType<typeof createAdminClient>,
  bucket: "service-images" | "social-media",
  paths: string[],
): Promise<boolean> {
  if (paths.length === 0) return false;
  let hadWarning = false;
  const CHUNK_SIZE = 100;
  for (let index = 0; index < paths.length; index += CHUNK_SIZE) {
    const chunk = paths.slice(index, index + CHUNK_SIZE);
    try {
      const { error } = await admin.storage.from(bucket).remove(chunk);
      if (error) {
        hadWarning = true;
        logEvent("warn", "lgpd_storage_cleanup_warning", {
          bucket,
          count: chunk.length,
          code: error.name,
        });
      }
    } catch {
      hadWarning = true;
      logEvent("warn", "lgpd_storage_cleanup_warning", {
        bucket,
        count: chunk.length,
        reason: "exception",
      });
    }
  }
  return hadWarning;
}

export interface ProviderClosureSummary {
  providerId: string;
  providerSlug: string;
  cancelledBookings: number;
  storageCleanupWarning: boolean;
}

export async function closeOwnedProvider(
  ownerId: string,
): Promise<ProviderClosureSummary> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("prepare_provider_closure", {
    p_owner_id: ownerId,
  });

  if (error) {
    if (error.message?.includes("provider_not_found")) {
      throw new AccountDeletionError(
        "provider_not_found",
        "Você não possui um estabelecimento ativo para encerrar.",
      );
    }
    logEvent("error", "lgpd_provider_closure_failed", {
      code: error.code ?? "unknown",
    });
    throw new AccountDeletionError(
      "rpc_failed",
      "Não foi possível encerrar o estabelecimento agora. Tente novamente em instantes.",
    );
  }

  const payload = (data ?? {}) as Record<string, unknown>;
  const serviceImagePaths = normalizePaths(payload.serviceImagePaths);
  const socialMediaPaths = normalizePaths(payload.socialMediaPaths);

  const [warnService, warnSocial] = await Promise.all([
    removeStorageBatch(admin, "service-images", serviceImagePaths),
    removeStorageBatch(admin, "social-media", socialMediaPaths),
  ]);

  logEvent("info", "lgpd_provider_closed", {
    cancelledBookings: Number(payload.cancelledBookings ?? 0),
    serviceImagesRemoved: serviceImagePaths.length,
    socialMediaRemoved: socialMediaPaths.length,
    storageCleanupWarning: warnService || warnSocial,
  });

  return {
    providerId: String(payload.providerId ?? ""),
    providerSlug: String(payload.providerSlug ?? ""),
    cancelledBookings: Number(payload.cancelledBookings ?? 0),
    storageCleanupWarning: warnService || warnSocial,
  };
}

export interface AccountDeletionSummary {
  hadProvider: boolean;
  cancelledProviderBookings: number;
  cancelledCustomerBookings: number;
  anonymizedCustomerBookings: number;
  storageCleanupWarning: boolean;
}

export async function deleteOwnAccount(
  userId: string,
): Promise<AccountDeletionSummary> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("prepare_account_deletion", {
    p_user_id: userId,
  });

  if (error) {
    if (error.message?.includes("account_not_found")) {
      throw new AccountDeletionError(
        "account_not_found",
        "Conta não encontrada.",
      );
    }
    logEvent("error", "lgpd_account_prepare_failed", {
      code: error.code ?? "unknown",
    });
    throw new AccountDeletionError(
      "rpc_failed",
      "Não foi possível preparar o encerramento da conta. Tente novamente em instantes.",
    );
  }

  const payload = (data ?? {}) as Record<string, unknown>;
  const serviceImagePaths = normalizePaths(payload.serviceImagePaths);
  const socialMediaPaths = normalizePaths(payload.socialMediaPaths);

  const [warnService, warnSocial] = await Promise.all([
    removeStorageBatch(admin, "service-images", serviceImagePaths),
    removeStorageBatch(admin, "social-media", socialMediaPaths),
  ]);

  const { error: authError } = await admin.auth.admin.deleteUser(userId);
  if (authError) {
    logEvent("error", "lgpd_auth_delete_failed", {
      status: authError.status ?? 0,
    });
    throw new AccountDeletionError(
      "auth_delete_failed",
      "Seus vínculos foram encerrados, mas não foi possível concluir a remoção final do acesso agora. Tente novamente em instantes.",
    );
  }

  logEvent("info", "lgpd_account_deleted", {
    hadProvider: Boolean(payload.hadProvider),
    cancelledProviderBookings: Number(payload.cancelledProviderBookings ?? 0),
    cancelledCustomerBookings: Number(payload.cancelledCustomerBookings ?? 0),
    anonymizedCustomerBookings: Number(payload.anonymizedCustomerBookings ?? 0),
    storageCleanupWarning: warnService || warnSocial,
  });

  return {
    hadProvider: Boolean(payload.hadProvider),
    cancelledProviderBookings: Number(payload.cancelledProviderBookings ?? 0),
    cancelledCustomerBookings: Number(payload.cancelledCustomerBookings ?? 0),
    anonymizedCustomerBookings: Number(payload.anonymizedCustomerBookings ?? 0),
    storageCleanupWarning: warnService || warnSocial,
  };
}
