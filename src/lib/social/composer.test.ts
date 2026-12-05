import { describe, expect, it } from "vitest";
import {
  CAPTION_MAX_LENGTH,
  EMPTY_COMPOSER_DRAFT,
  MAX_MEDIA_ITEMS,
  suggestKind,
  isComposerDraftDirty,
  validateComposerDraft,
  type ComposerDraft,
} from "@/lib/social/composer";
import { SOCIAL_KIND_LIST } from "@/lib/social/kinds";

const validImage = {
  url: "blob:preview",
  alt: "Detalhe do acabamento de um corte masculino com degradê baixo",
  aspect: "portrait" as const,
};

function draft(overrides: Partial<ComposerDraft> = {}): ComposerDraft {
  return {
    ...EMPTY_COMPOSER_DRAFT,
    caption: "Resultado do atendimento de hoje, com acabamento na navalha.",
    media: [validImage],
    ...overrides,
  };
}

describe("social/composer", () => {
  it("aceita um rascunho completo de resultado", () => {
    const result = validateComposerDraft(draft());
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual({});
    expect(result.captionLength).toBeGreaterThan(12);
  });

  it("exige legenda com tamanho mínimo e respeita o máximo", () => {
    expect(validateComposerDraft(draft({ caption: "   " })).errors.caption).toContain(
      "Escreva uma legenda",
    );
    expect(validateComposerDraft(draft({ caption: "curta" })).errors.caption).toContain(
      "pelo menos",
    );
    const long = validateComposerDraft(draft({ caption: "a".repeat(CAPTION_MAX_LENGTH + 1) }));
    expect(long.errors.caption).toContain("passa de");
  });

  it("exige mídia nos tipos visuais e permite texto nos tipos editoriais", () => {
    for (const kind of ["result", "portfolio", "product"] as const) {
      const result = validateComposerDraft(draft({ kind, media: [], productName: "Bolo" }));
      expect(result.errors.media).toContain("precisa de pelo menos uma imagem");
    }

    expect(validateComposerDraft(draft({ kind: "tip", media: [] })).valid).toBe(true);
    expect(validateComposerDraft(draft({ kind: "news", media: [] })).valid).toBe(true);
    expect(
      validateComposerDraft(draft({ kind: "service", media: [], serviceId: null })).errors.service,
    ).toContain("Selecione o serviço");
    expect(
      validateComposerDraft(draft({ kind: "service", media: [], serviceId: "svc-1" })).valid,
    ).toBe(true);
  });

  it("exige exatamente duas imagens em antes e depois", () => {
    const single = validateComposerDraft(draft({ kind: "before_after" }));
    expect(single.errors.media).toBe("Antes e depois usa exatamente duas imagens.");

    const pair = validateComposerDraft(
      draft({
        kind: "before_after",
        media: [validImage, { ...validImage, alt: "Depois do acabamento, mesma luz e ângulo" }],
      }),
    );
    expect(pair.valid).toBe(true);
  });

  it("exige descrição de imagem dentro da faixa", () => {
    expect(
      validateComposerDraft(draft({ media: [{ ...validImage, alt: "curta" }] })).errors.mediaAlt,
    ).toContain("pelo menos");
    expect(
      validateComposerDraft(draft({ media: [{ ...validImage, alt: "x".repeat(200) }] })).errors
        .mediaAlt,
    ).toContain("até");
  });

  it("limita a quantidade de imagens", () => {
    const media = Array.from({ length: MAX_MEDIA_ITEMS + 1 }, () => validImage);
    expect(validateComposerDraft(draft({ media })).errors.media).toContain("no máximo");
  });

  it("exige nome do produto no tipo produto", () => {
    expect(validateComposerDraft(draft({ kind: "product", productName: "" })).errors.product).toBe(
      "Diga o nome do produto.",
    );
    expect(
      validateComposerDraft(draft({ kind: "product", productName: "Bolo de assinatura" })).valid,
    ).toBe(true);
  });

  it("sugere tipo a partir do contexto", () => {
    expect(suggestKind(true)).toBe("service");
    expect(suggestKind(false)).toBe("result");
  });

  it("todos os tipos têm metadados completos", () => {
    for (const meta of SOCIAL_KIND_LIST) {
      expect(meta.label.length).toBeGreaterThan(3);
      expect(meta.shortLabel.length).toBeGreaterThan(2);
      expect(meta.description.length).toBeGreaterThan(10);
      expect(meta.glyph.length).toBeGreaterThan(0);
    }
  });
});

describe("isComposerDraftDirty", () => {
  it("é limpo no rascunho vazio", () => {
    expect(isComposerDraftDirty(EMPTY_COMPOSER_DRAFT)).toBe(false);
  });

  it("marca legenda, mídia, produto ou serviço", () => {
    expect(
      isComposerDraftDirty({ ...EMPTY_COMPOSER_DRAFT, caption: "texto" }),
    ).toBe(true);
    expect(
      isComposerDraftDirty({
        ...EMPTY_COMPOSER_DRAFT,
        media: [{ url: null, alt: "", aspect: "square" }],
      }),
    ).toBe(true);
    expect(
      isComposerDraftDirty({ ...EMPTY_COMPOSER_DRAFT, productName: "Kit" }),
    ).toBe(true);
    expect(
      isComposerDraftDirty({ ...EMPTY_COMPOSER_DRAFT, serviceId: "s1" }),
    ).toBe(true);
  });
});
