import { describe, expect, it } from "vitest";

import {
  COMMENT_MAX_LENGTH,
  isCommentCursor,
  isSupportedReactionKind,
  validateCommentBody,
} from "@/lib/social/engagement";

describe("validateCommentBody", () => {
  it("aceita e normaliza comentário dentro do limite", () => {
    const result = validateCommentBody("  Trabalho ficou excelente!  ");
    expect(result).toEqual({
      valid: true,
      body: "Trabalho ficou excelente!",
    });
  });

  it("recusa corpo vazio ou só de espaços", () => {
    expect(validateCommentBody("").valid).toBe(false);
    expect(validateCommentBody("   \n\t  ").valid).toBe(false);
    expect(validateCommentBody(undefined as unknown as string).valid).toBe(false);
  });

  it("recusa corpo acima de 600 caracteres", () => {
    const result = validateCommentBody("x".repeat(COMMENT_MAX_LENGTH + 1));
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toContain("600");
    }
  });

  it("aceita exatamente 600 caracteres", () => {
    expect(validateCommentBody("x".repeat(COMMENT_MAX_LENGTH)).valid).toBe(true);
  });
});

describe("isSupportedReactionKind", () => {
  it("aceita o único tipo do catálogo do banco", () => {
    expect(isSupportedReactionKind("like")).toBe(true);
  });

  it("recusa tipos fora do catálogo sem lançar erro", () => {
    expect(isSupportedReactionKind("celebrate")).toBe(false);
    expect(isSupportedReactionKind("")).toBe(false);
    expect(isSupportedReactionKind("LIKE")).toBe(false);
  });
});

describe("isCommentCursor", () => {
  it("aceita UUID válido", () => {
    expect(
      isCommentCursor("123e4567-e89b-4e3d-a456-426614174000"),
    ).toBe(true);
  });

  it("recusa valores vazios, malformados ou não UUID", () => {
    expect(isCommentCursor(null)).toBe(false);
    expect(isCommentCursor(undefined)).toBe(false);
    expect(isCommentCursor("")).toBe(false);
    expect(isCommentCursor("pagina-2")).toBe(false);
    expect(isCommentCursor("123e4567e89b4e3da456426614174000")).toBe(false);
    expect(isCommentCursor("00000000-0000-0000-0000-000000000000")).toBe(false);
  });
});
