import { describe, expect, it } from "vitest";
import {
  compactCount,
  formatDuration,
  formatPrice,
  initials,
  longDateTime,
  relativeTime,
} from "@/lib/social/format";

const now = new Date("2026-11-29T12:00:00.000Z");

describe("social/format", () => {
  it("mostra tempo relativo em faixas legíveis", () => {
    expect(relativeTime("2026-11-29T11:59:30.000Z", now)).toBe("agora");
    expect(relativeTime("2026-11-29T11:35:00.000Z", now)).toBe("há 25 min");
    expect(relativeTime("2026-11-29T06:00:00.000Z", now)).toBe("há 6 h");
    expect(relativeTime("2026-11-28T09:00:00.000Z", now)).toBe("ontem");
    expect(relativeTime("2026-11-26T12:00:00.000Z", now)).toBe("há 3 dias");
    expect(relativeTime("2026-11-12T12:00:00.000Z", now)).toBe("12 de nov.");
    expect(relativeTime("2025-11-12T12:00:00.000Z", now)).toBe("12 de nov. de 2025");
    expect(relativeTime("data-invalida", now)).toBe("");
  });

  it("não transforma data futura em número negativo", () => {
    expect(relativeTime("2026-12-01T00:00:00.000Z", now)).toBe("agora");
  });

  it("formata data longa em UTC", () => {
    expect(longDateTime("2026-11-29T09:40:00.000Z")).toBe("29 de novembro de 2026, 09:40");
    expect(longDateTime("nope")).toBe("");
  });

  it("formata preço e duração sem inventar zero", () => {
    expect(formatPrice(7000)).toBe("R$ 70,00");
    expect(formatPrice(180000)).toBe("R$ 1.800,00");
    expect(formatPrice(0)).toBeNull();
    expect(formatPrice(null)).toBeNull();

    expect(formatDuration(45)).toBe("45 min");
    expect(formatDuration(90)).toBe("1 h 30");
    expect(formatDuration(120)).toBe("2 h");
    expect(formatDuration(0)).toBeNull();
  });

  it("gera iniciais sem depender de acento ou tamanho do nome", () => {
    expect(initials("Rafael Barbearia")).toBe("RB");
    expect(initials("Bianca")).toBe("BI");
    expect(initials("  ")).toBe("?");
  });

  it("compacta contadores", () => {
    expect(compactCount(0)).toBe("0");
    expect(compactCount(38)).toBe("38");
    expect(compactCount(1200)).toBe("1,2 mil");
    expect(compactCount(12400)).toBe("12 mil");
  });
});
