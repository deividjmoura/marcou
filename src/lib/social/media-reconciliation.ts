import "server-only";
import { socialMediaAdmin } from "./media-admin";
import { logEvent } from "@/server/log";

export interface SocialMediaReconciliationResult {
  removed: number;
  failed: number;
}

/**
 * Internal garbage collector. The database RPC atomically claims only old,
 * unreferenced Storage objects and records a deletion fence before Storage I/O.
 * Never enumerate or delete objects directly from the bucket.
 */
export async function reconcileOrphanSocialMedia(): Promise<SocialMediaReconciliationResult> {
  const admin = socialMediaAdmin();
  const { data, error } = await admin.rpc("claim_social_media_orphans", { p_limit: 100 });
  if (error || !Array.isArray(data)) {
    logEvent("warn", "social_media_reconciliation_failed");
    throw new Error("social_media_reconciliation_failed");
  }

  let removed = 0;
  let failed = 0;

  for (const item of data) {
    const { error: removeError } = await admin.storage
      .from(item.bucket_id)
      .remove([item.storage_path])
      .catch(() => ({ error: true }));

    if (removeError) failed++;
    else removed++;
  }

  logEvent("info", "social_media_reconciled", { removed, failed });
  return { removed, failed };
}

/** Backwards-compatible internal alias for existing callers. */
export const reconcilePostMedia = reconcileOrphanSocialMedia;
