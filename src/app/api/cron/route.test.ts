import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  createClient: vi.fn(),
  reconcile: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: mocks.createClient,
}));

vi.mock("@/lib/social/media-reconciliation", () => ({
  reconcileOrphanSocialMedia: mocks.reconcile,
}));

import { GET } from "@/app/api/cron/route";

const secret = "scheduler-test-secret";

function request(authorization?: string) {
  return new Request("https://marcou.test/api/cron", {
    headers: authorization ? { authorization } : {},
  });
}

function expectPrivateNoStore(response: Response) {
  expect(response.headers.get("cache-control")).toBe("private, no-store, max-age=0");
  expect(response.headers.get("pragma")).toBe("no-cache");
  expect(response.headers.get("expires")).toBe("0");
}

describe("GET /api/cron maintenance scheduler", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", secret);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project-ref.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-test-key");
    mocks.rpc.mockReset();
    mocks.reconcile.mockReset().mockResolvedValue({ removed: 3, failed: 1 });
    mocks.createClient.mockReset().mockReturnValue({ rpc: mocks.rpc });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("denies requests without the bearer secret and returns private no-store", async () => {
    const response = await GET(request());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
    expectPrivateNoStore(response);
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });

  it("returns 503 when Supabase URL is absent", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    const response = await GET(request("Bearer " + secret));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "cron_not_configured" });
    expectPrivateNoStore(response);
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });

  it("returns 503 when service-role key is absent", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const response = await GET(request(`Bearer ${secret}`));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "cron_not_configured" });
    expectPrivateNoStore(response);
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });

  it("runs reminders, prunes rate-limit buckets and reconciles orphan media", async () => {
    mocks.rpc.mockImplementation((name: string) =>
      name === "create_booking_reminders"
        ? { data: 2, error: null }
        : { data: 7, error: null },
    );
    const response = await GET(request(`Bearer ${secret}`));
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.ok).toBe(true);
    expect(payload.jobs.reminders).toEqual({ status: "succeeded", created: 2 });
    expect(payload.jobs.rateLimitBuckets).toEqual({ status: "succeeded", deleted: 7 });
    expect(payload.jobs.socialMedia).toEqual({ status: "succeeded", removed: 3, failed: 1 });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenCalledWith("create_booking_reminders", {
      p_within_hours: 24,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("prune_rate_limit_buckets", {
      p_retention_seconds: 86400,
    });
    expect(mocks.reconcile).toHaveBeenCalledTimes(1);
    expectPrivateNoStore(response);
  });

  it("keeps the cron healthy when rate-limit pruning returns an error", async () => {
    mocks.rpc.mockImplementation((name: string) =>
      name === "create_booking_reminders"
        ? { data: 1, error: null }
        : { data: null, error: { code: "42501" } },
    );
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    const response = await GET(request(`Bearer ${secret}`));
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.jobs.reminders).toEqual({ status: "succeeded", created: 1 });
    expect(payload.jobs.rateLimitBuckets).toEqual({ status: "failed", deleted: null });
    expect(payload.jobs.socialMedia).toEqual({ status: "succeeded", removed: 3, failed: 1 });
    expectPrivateNoStore(response);
    log.mockRestore();
  });

  it("keeps media reconciliation running when rate-limit pruning throws", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: 1, error: null }).mockRejectedValueOnce(
      new Error("private rate limit diagnostic"),
    );
    const response = await GET(request(`Bearer ${secret}`));
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.jobs.rateLimitBuckets).toEqual({ status: "failed", deleted: null });
    expect(payload.jobs.socialMedia).toEqual({ status: "succeeded", removed: 3, failed: 1 });
    expect(mocks.reconcile).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(payload)).not.toContain("private rate limit diagnostic");
    expectPrivateNoStore(response);
  });

  it("keeps reminders and rate-limit pruning successful when media reconciliation fails", async () => {
    mocks.rpc.mockResolvedValue({ data: 1, error: null });
    mocks.reconcile.mockRejectedValue(new Error("private storage diagnostic"));
    const response = await GET(request(`Bearer ${secret}`));
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.jobs.reminders).toEqual({ status: "succeeded", created: 1 });
    expect(payload.jobs.rateLimitBuckets).toEqual({ status: "succeeded", deleted: 1 });
    expect(payload.jobs.socialMedia).toEqual({ status: "failed", removed: null, failed: null });
    expect(JSON.stringify(payload)).not.toContain("private storage diagnostic");
    expectPrivateNoStore(response);
  });

  it("returns a generic error when the reminder RPC fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "private db detail" } });
    const response = await GET(request(`Bearer ${secret}`));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toEqual({ error: "cron_job_failed" });
    const logged = log.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("cron_reminders_failed");
    expect(logged).toContain("42501");
    expect(logged).not.toContain("private db detail");
    expect(JSON.stringify(body)).not.toContain("private db detail");
    expect(mocks.reconcile).not.toHaveBeenCalled();
    expectPrivateNoStore(response);
    log.mockRestore();
  });

  it("handles thrown exceptions without exposing their details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.rpc.mockRejectedValue(new Error("secret/query details"));
    const response = await GET(request(`Bearer ${secret}`));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "cron_job_failed" });
    const logged = log.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("cron_job_failed");
    expect(logged).toContain('"errorName":"Error"');
    expect(logged).not.toContain("secret/query details");
    expect(mocks.reconcile).not.toHaveBeenCalled();
    expectPrivateNoStore(response);
    log.mockRestore();
  });
});
