import { describe, expect, it } from "vitest";

import {
  REPORT_DETAILS_MAX_LENGTH,
  SOCIAL_REPORT_REASONS,
  validateReportDetails,
  validateReportReason,
} from "@/lib/social/safety";

describe("validateReportReason", () => {
  it("aceita todos os motivos do catálogo do banco", () => {
    for (const reason of SOCIAL_REPORT_REASONS) {
      expect(validateReportReason(reason)).toEqual({ valid: true, reason });
    }
  });

  it("recusa motivos fora do catálogo sem lançar erro", () => {
    expect(validateReportReason("nao-gosto").valid).toBe(false);
    expect(validateReportReason("").valid).toBe(false);
    expect(validateReportReason("SPAM").valid).toBe(false);
  });
});

describe("validateReportDetails", () => {
  it("normaliza ausente ou branco para null (string vazia viola o CHECK)", () => {
    expect(validateReportDetails(null)).toEqual({ valid: true, details: null });
    expect(validateReportDetails(undefined)).toEqual({ valid: true, details: null });
    expect(validateReportDetails("   ")).toEqual({ valid: true, details: null });
  });

  it("normaliza espaços e mantém texto válido", () => {
    expect(validateReportDetails("  Conteúdo repetido várias vezes  ")).toEqual({
      valid: true,
      details: "Conteúdo repetido várias vezes",
    });
  });

  it("recusa acima de 500 caracteres", () => {
    const result = validateReportDetails("x".repeat(REPORT_DETAILS_MAX_LENGTH + 1));
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toContain("500");
    }
  });

  it("aceita exatamente 500 caracteres", () => {
    expect(validateReportDetails("x".repeat(REPORT_DETAILS_MAX_LENGTH)).valid).toBe(
      true,
    );
  });
});
