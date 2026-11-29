import { describe, expect, it } from "vitest";
import {
  RATE_LIMIT_BUCKET_PATTERN,
  RATE_LIMIT_POLICIES,
  clientAddress,
  isIpLike,
  rateLimitSubject,
  retryAfterMessage,
} from "./rate-limit";

function headersOf(values: Record<string, string>) {
  const lower = new Map(Object.entries(values).map(([key, value]) => [key.toLowerCase(), value]));
  return { get: (name: string) => lower.get(name.toLowerCase()) ?? null };
}

describe("políticas de rate limiting", () => {
  it("usa buckets válidos para o banco, limites positivos e janelas de até 24h", () => {
    for (const policy of Object.values(RATE_LIMIT_POLICIES)) {
      expect(policy.bucket).toMatch(RATE_LIMIT_BUCKET_PATTERN);
      expect(policy.limit).toBeGreaterThan(0);
      expect(policy.limit).toBeLessThanOrEqual(100000);
      expect(policy.windowSeconds).toBeGreaterThanOrEqual(1);
      expect(policy.windowSeconds).toBeLessThanOrEqual(86400);
    }
  });

  it("mantém tetos conservadores para login, cadastro e recuperação", () => {
    expect(RATE_LIMIT_POLICIES.passwordLogin.limit).toBeLessThanOrEqual(10);
    expect(RATE_LIMIT_POLICIES.signup.windowSeconds).toBe(3600);
    expect(RATE_LIMIT_POLICIES.passwordRecovery.limit).toBeLessThanOrEqual(5);
    expect(RATE_LIMIT_POLICIES.bookingCreate.limit).toBeLessThanOrEqual(20);
  });

  it("não compartilha bucket entre políticas diferentes", () => {
    const buckets = Object.values(RATE_LIMIT_POLICIES).map((policy) => policy.bucket);
    expect(new Set(buckets).size).toBe(buckets.length);
  });
});

describe("clientAddress", () => {
  it("prefere o cabeçalho confiável da Netlify", () => {
    expect(
      clientAddress(
        headersOf({
          "x-nf-client-connection-ip": "189.10.20.30",
          "x-forwarded-for": "10.0.0.1",
        }),
      ),
    ).toBe("189.10.20.30");
  });

  it("usa o primeiro IP de x-forwarded-for quando não há cabeçalho da Netlify", () => {
    expect(
      clientAddress(headersOf({ "x-forwarded-for": "203.0.113.7, 70.41.3.18" })),
    ).toBe("203.0.113.7");
  });

  it("aceita IPv6 e normaliza para minúsculas", () => {
    expect(clientAddress(headersOf({ "x-real-ip": "2001:DB8::1" }))).toBe("2001:db8::1");
  });

  it("ignora valores que não são endereços", () => {
    expect(clientAddress(headersOf({ "x-forwarded-for": "não-é-ip" }))).toBeNull();
    expect(clientAddress(headersOf({ "x-forwarded-for": "999.1.1.1" }))).toBeNull();
    expect(clientAddress(headersOf({}))).toBeNull();
  });
});

describe("isIpLike", () => {
  it("valida IPv4 dentro da faixa e rejeita octetos inválidos", () => {
    expect(isIpLike("192.168.0.10")).toBe(true);
    expect(isIpLike("256.0.0.1")).toBe(false);
    expect(isIpLike("1.2.3")).toBe(false);
  });

  it("aceita IPv6 e rejeita texto com dois-pontos sem cara de endereço", () => {
    expect(isIpLike("::1")).toBe(true);
    expect(isIpLike("texto:com:dois-pontos")).toBe(false);
  });
});

describe("rateLimitSubject", () => {
  it("combina IP e identificador normalizados", () => {
    expect(
      rateLimitSubject({ address: "203.0.113.7", identifier: "Pessoa@Exemplo.com" }),
    ).toBe("ip=203.0.113.7|id=pessoa@exemplo.com");
  });

  it("funciona com apenas um dos dois lados", () => {
    expect(rateLimitSubject({ address: "203.0.113.7" })).toBe("ip=203.0.113.7|id=-");
    expect(rateLimitSubject({ address: null, identifier: "abc" })).toBe("ip=-|id=abc");
  });

  it("retorna null sem IP e sem identificador", () => {
    expect(rateLimitSubject({ address: null, identifier: "" })).toBeNull();
    expect(rateLimitSubject({ address: "   ", identifier: null })).toBeNull();
  });
});

describe("retryAfterMessage", () => {
  it("converte segundos em minutos, arredondando para cima", () => {
    expect(retryAfterMessage(30)).toContain("1 min");
    expect(retryAfterMessage(61)).toContain("2 min");
    expect(retryAfterMessage(0)).toContain("1 min");
  });
});
