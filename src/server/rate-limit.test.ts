import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  createClient: vi.fn(),
  headers: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));

import { RATE_LIMIT_POLICIES } from "@/lib/rate-limit";
import { enforceRateLimit, hashRateLimitSubject } from "./rate-limit";

const logLines: string[] = [];
const originalWarn = console.warn;
const originalError = console.error;

function requestHeaders(values: Record<string, string>) {
  const lower = new Map(Object.entries(values).map(([key, value]) => [key.toLowerCase(), value]));
  return { get: (name: string) => lower.get(name.toLowerCase()) ?? null };
}

function configureSupabase(url = "https://project-ref.supabase.co") {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-test-key");
  vi.stubEnv("RATE_LIMIT_HASH_SECRET", "");
}

beforeEach(() => {
  vi.clearAllMocks();
  configureSupabase();
  logLines.length = 0;
  console.warn = ((line: string) => logLines.push(line)) as never;
  console.error = ((line: string) => logLines.push(line)) as never;
  mocks.headers.mockResolvedValue(
    requestHeaders({ "x-nf-client-connection-ip": "203.0.113.7" }),
  );
  mocks.createClient.mockReturnValue({ rpc: mocks.rpc });
});

afterEach(() => {
  vi.unstubAllEnvs();
  console.warn = originalWarn;
  console.error = originalError;
});

describe("hashRateLimitSubject", () => {
  it("produz HMAC-SHA256 hexadecimal e não devolve o sujeito original", () => {
    const hash = hashRateLimitSubject("ip=203.0.113.7|id=pessoa@exemplo.com", "segredo");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("pessoa@exemplo.com");
  });

  it("muda com o segredo e com o sujeito", () => {
    const base = hashRateLimitSubject("sujeito", "segredo-a");
    expect(hashRateLimitSubject("sujeito", "segredo-b")).not.toBe(base);
    expect(hashRateLimitSubject("outro", "segredo-a")).not.toBe(base);
  });

  it("exige sujeito e segredo", () => {
    expect(() => hashRateLimitSubject("", "segredo")).toThrow();
    expect(() => hashRateLimitSubject("sujeito", "")).toThrow();
  });
});

describe("enforceRateLimit", () => {
  it("permite quando o contador está dentro do limite", async () => {
    mocks.rpc.mockResolvedValue({
      data: [{ allowed: true, remaining: 4, retry_after_seconds: 120 }],
      error: null,
    });

    const decision = await enforceRateLimit(RATE_LIMIT_POLICIES.passwordLogin, {
      identifier: "pessoa@exemplo.com",
    });

    expect(decision).toMatchObject({ allowed: true, skipped: false });
    expect(mocks.rpc).toHaveBeenCalledWith("consume_rate_limit", {
      p_bucket: RATE_LIMIT_POLICIES.passwordLogin.bucket,
      p_subject_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      p_limit: RATE_LIMIT_POLICIES.passwordLogin.limit,
      p_window_seconds: RATE_LIMIT_POLICIES.passwordLogin.windowSeconds,
    });
    const [, args] = mocks.rpc.mock.calls[0] as [string, Record<string, unknown>];
    expect(String(args.p_subject_hash)).not.toContain("pessoa@exemplo.com");
    expect(String(args.p_subject_hash)).not.toContain("203.0.113.7");
  });

  it("bloqueia quando o banco nega e informa o Retry-After", async () => {
    mocks.rpc.mockResolvedValue({
      data: [{ allowed: false, remaining: 0, retry_after_seconds: 42 }],
      error: null,
    });

    const decision = await enforceRateLimit(RATE_LIMIT_POLICIES.passwordRecovery, {
      identifier: "pessoa@exemplo.com",
    });

    expect(decision).toEqual({ allowed: false, retryAfterSeconds: 42, skipped: false });
    expect(logLines.join("\n")).toContain("rate_limit_blocked");
    expect(logLines.join("\n")).not.toContain("pessoa@exemplo.com");
  });

  it("aceita o formato de retorno como objeto único", async () => {
    mocks.rpc.mockResolvedValue({
      data: { allowed: true, remaining: 9, retry_after_seconds: 10 },
      error: null,
    });
    const decision = await enforceRateLimit(RATE_LIMIT_POLICIES.bookingCreate, {
      identifier: "user-id",
    });
    expect(decision.allowed).toBe(true);
  });

  it("fail-open quando o Supabase não está configurado", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    const decision = await enforceRateLimit(RATE_LIMIT_POLICIES.passwordLogin, {
      identifier: "pessoa@exemplo.com",
    });

    expect(decision).toMatchObject({ allowed: true, skipped: true, reason: "not_configured" });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(logLines.join("\n")).toContain("rate_limit_unavailable");
  });

  it("fail-open sem sujeito identificável", async () => {
    mocks.headers.mockResolvedValue(requestHeaders({}));

    const decision = await enforceRateLimit(RATE_LIMIT_POLICIES.signup, {});

    expect(decision).toMatchObject({ allowed: true, skipped: true, reason: "missing_subject" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("fail-open quando a RPC retorna erro", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "PGRST001" } });

    const decision = await enforceRateLimit(RATE_LIMIT_POLICIES.passwordLogin, {
      identifier: "pessoa@exemplo.com",
    });

    expect(decision).toMatchObject({ allowed: true, skipped: true, reason: "unavailable" });
    expect(logLines.join("\n")).toContain("rate_limit_unavailable");
  });

  it("fail-open quando a RPC lança exceção", async () => {
    mocks.rpc.mockRejectedValue(new Error("network down"));

    const decision = await enforceRateLimit(RATE_LIMIT_POLICIES.passwordLogin, {
      identifier: "pessoa@exemplo.com",
    });

    expect(decision).toMatchObject({ allowed: true, skipped: true, reason: "unavailable" });
    expect(logLines.join("\n")).not.toContain("network down");
  });

  it("fail-open quando a resposta não tem o formato esperado", async () => {
    mocks.rpc.mockResolvedValue({ data: { unexpected: true }, error: null });

    const decision = await enforceRateLimit(RATE_LIMIT_POLICIES.passwordLogin, {
      identifier: "pessoa@exemplo.com",
    });

    expect(decision).toMatchObject({ allowed: true, skipped: true, reason: "unavailable" });
  });

  it("rejeita política com bucket fora do contrato do banco", async () => {
    await expect(
      enforceRateLimit({ bucket: "Auth.Login", limit: 5, windowSeconds: 60 }),
    ).rejects.toThrow("invalid_rate_limit_policy");
  });
});
