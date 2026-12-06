import "server-only";
import { createClient } from "@supabase/supabase-js";
import { isCronAuthorized } from "@/server/cron-auth";
import { reconcileOrphanSocialMedia } from "@/lib/social/media-reconciliation";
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
      logEvent("error", "cron_reminders_failed", { code: reminders.error.code });
      return response({ error: "cron_job_failed" }, 500);
    }

    // Independent maintenance jobs must not turn a successful reminder run
    // into a failed cron response. Both are idempotent and bounded.
    let pruneJob:
      | { status: "succeeded"; deleted: number }
      | { status: "failed"; deleted: null };

    try {
      const pruned = await supabase.rpc("prune_rate_limit_buckets", {
        p_retention_seconds: 86400,
      });
      if (pruned.error) {
        logEvent("warn", "rate_limit_prune_failed", { code: pruned.error.code });
        pruneJob = { status: "failed", deleted: null };
      } else {
        pruneJob = { status: "succeeded", deleted: Number(pruned.data ?? 0) };
      }
    } catch {
      logEvent("warn", "rate_limit_prune_failed");
      pruneJob = { status: "failed", deleted: null };
    }

    let mediaJob:
      | { status: "succeeded"; removed: number; failed: number }
      | { status: "failed"; removed: null; failed: null };

    try {
      const result = await reconcileOrphanSocialMedia();
      mediaJob = { status: "succeeded", ...result };
    } catch {
      logEvent("warn", "cron_social_media_reconciliation_failed");
      mediaJob = { status: "failed", removed: null, failed: null };
    }

    return response({
      ok: true,
      ranAt: new Date().toISOString(),
      jobs: {
        reminders: { status: "succeeded", created: reminders.data ?? 0 },
        rateLimitBuckets: pruneJob,
        socialMedia: mediaJob,
      },
    });
  } catch (error) {
    logEvent("error", "cron_job_failed", errorSummary(error));
    return response({ error: "cron_job_failed" }, 500);
  }
}
