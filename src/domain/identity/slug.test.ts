import { describe, expect, it } from "vitest";
import {
  isReservedProviderSlug,
  normalizeProviderSlug,
  providerSlugErrorMessage,
  validateProviderSlug,
} from "./slug";

describe("normalizeProviderSlug", () => {
  it("normaliza maiúsculas, espaços e underscores", () => {
    expect(normalizeProviderSlug("  Studio Ana  ")).toBe("studio-ana");
    expect(normalizeProviderSlug("Studio_Ana")).toBe("studio-ana");
    expect(normalizeProviderSlug("STUDIO---ANA")).toBe("studio-ana");
  });

  it("remove diacríticos", () => {
    expect(normalizeProviderSlug("Salão Beleza")).toBe("salao-beleza");
    expect(normalizeProviderSlug("José")).toBe("jose");
  });

  it("remove caracteres inválidos", () => {
    expect(normalizeProviderSlug("ana@studio!")).toBe("anastudio");
  });
});

describe("validateProviderSlug", () => {
  it("aceita slug válido", () => {
    expect(validateProviderSlug("studio-ana")).toEqual({
      ok: true,
      slug: "studio-ana",
    });
  });

  it("normaliza antes de validar", () => {
    expect(validateProviderSlug("Studio Ana")).toEqual({
      ok: true,
      slug: "studio-ana",
    });
  });

  it("rejeita vazio", () => {
    expect(validateProviderSlug("")).toEqual({ ok: false, reason: "empty" });
    expect(validateProviderSlug("   ")).toEqual({ ok: false, reason: "empty" });
  });

  it("rejeita muito curto", () => {
    expect(validateProviderSlug("ab")).toEqual({
      ok: false,
      reason: "too_short",
    });
  });

  it("rejeita muito longo", () => {
    expect(validateProviderSlug("a".repeat(49))).toEqual({
      ok: false,
      reason: "too_long",
    });
  });

  it("rejeita slugs reservados", () => {
    for (const reserved of [
      "admin",
      "login",
      "painel",
      "marcou",
      "api",
      "p",
      "social",
    ]) {
      expect(isReservedProviderSlug(reserved)).toBe(true);
      expect(validateProviderSlug(reserved)).toEqual({
        ok: false,
        reason: "reserved",
      });
    }
  });

  it("não marca slug legítimo como reservado", () => {
    expect(isReservedProviderSlug("studio-ana")).toBe(false);
    expect(validateProviderSlug("studio-ana").ok).toBe(true);
  });
});

describe("providerSlugErrorMessage", () => {
  it("retorna mensagens amigáveis", () => {
    expect(providerSlugErrorMessage("reserved")).toMatch(/reservado/i);
    expect(providerSlugErrorMessage("too_short")).toMatch(/3/);
  });
});
