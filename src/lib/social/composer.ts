import { SOCIAL_KIND_META } from "@/lib/social/kinds";
import {
  SOCIAL_MEDIA_ASPECTS,
  SOCIAL_POST_KINDS,
  type SocialMediaAspect,
  type SocialPostKind,
} from "@/lib/social/types";

/**
 * Validação do rascunho de publicação. Pura e sem I/O para poder ser usada no
 * cliente (feedback imediato) e no servidor (fonte de verdade).
 *
 * Limites deliberadamente conservadores: legenda curta cabe no card e no
 * detalhe sem "ver mais"; mídia exige texto alternativo (acessibilidade) e
 * formato conhecido.
 */

export const CAPTION_MAX_LENGTH = 600;
export const CAPTION_MIN_LENGTH = 12;
export const MEDIA_ALT_MAX_LENGTH = 160;
export const MEDIA_ALT_MIN_LENGTH = 6;
export const MAX_MEDIA_ITEMS = 4;

export interface ComposerMediaDraft {
  /** URL já resolvida (demo) ou `null` quando ainda é só prévia local. */
  url: string | null;
  alt: string;
  aspect: SocialMediaAspect;
  /** Arquivo bruto selecionado no cliente para envio multipart no modo real. */
  file?: File | null;
}

export interface ComposerDraft {
  kind: SocialPostKind;
  caption: string;
  media: ComposerMediaDraft[];
  serviceId?: string | null;
  productName?: string | null;
}

export type ComposerField =
  | "kind"
  | "caption"
  | "media"
  | "mediaAlt"
  | "service"
  | "product";

export interface ComposerValidation {
  valid: boolean;
  errors: Partial<Record<ComposerField, string>>;
  captionLength: number;
}

export const EMPTY_COMPOSER_DRAFT: ComposerDraft = {
  kind: "result",
  caption: "",
  media: [],
  serviceId: null,
  productName: null,
};

function isAspect(value: unknown): value is SocialMediaAspect {
  return (SOCIAL_MEDIA_ASPECTS as readonly unknown[]).includes(value);
}

export function validateComposerDraft(draft: ComposerDraft): ComposerValidation {
  const errors: ComposerValidation["errors"] = {};
  const caption = draft.caption.trim();
  const meta = SOCIAL_KIND_META[draft.kind];

  if (!SOCIAL_POST_KINDS.includes(draft.kind)) {
    errors.kind = "Escolha um tipo de publicação.";
  }

  if (caption.length === 0) {
    errors.caption = "Escreva uma legenda para a publicação.";
  } else if (caption.length < CAPTION_MIN_LENGTH) {
    errors.caption = `Conte um pouco mais: pelo menos ${CAPTION_MIN_LENGTH} caracteres.`;
  } else if (caption.length > CAPTION_MAX_LENGTH) {
    errors.caption = `A legenda passa de ${CAPTION_MAX_LENGTH} caracteres.`;
  }

  if (draft.media.length > MAX_MEDIA_ITEMS) {
    errors.media = `Use no máximo ${MAX_MEDIA_ITEMS} imagens.`;
  } else if (meta.requiresMedia && draft.media.length === 0) {
    errors.media = `${meta.shortLabel} precisa de pelo menos uma imagem.`;
  } else if (draft.kind === "before_after" && draft.media.length !== 2) {
    errors.media = "Antes e depois usa exatamente duas imagens.";
  }

  const badAspect = draft.media.some((item) => !isAspect(item.aspect));
  if (badAspect && !errors.media) {
    errors.media = "Formato de imagem não suportado.";
  }

  const altMissing = draft.media.some(
    (item) => item.alt.trim().length < MEDIA_ALT_MIN_LENGTH,
  );
  if (altMissing) {
    errors.mediaAlt = `Descreva cada imagem em pelo menos ${MEDIA_ALT_MIN_LENGTH} caracteres.`;
  }
  const altTooLong = draft.media.some(
    (item) => item.alt.trim().length > MEDIA_ALT_MAX_LENGTH,
  );
  if (altTooLong && !errors.mediaAlt) {
    errors.mediaAlt = `A descrição da imagem vai até ${MEDIA_ALT_MAX_LENGTH} caracteres.`;
  }

  if (draft.kind === "service" && !(draft.serviceId ?? "").trim()) {
    errors.service = "Selecione o serviço que deseja divulgar.";
  }

  if (draft.kind === "product" && !(draft.productName ?? "").trim()) {
    errors.product = "Diga o nome do produto.";
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    captionLength: caption.length,
  };
}

/** Sugestão de tipo a partir do contexto (o profissional pode trocar). */
/** Rascunho com conteúdo que se perde ao sair/recarregar. */
export function isComposerDraftDirty(draft: ComposerDraft): boolean {
  return (
    draft.caption.trim().length > 0 ||
    draft.media.length > 0 ||
    Boolean(draft.productName?.trim()) ||
    Boolean(draft.serviceId)
  );
}

export function suggestKind(hasService: boolean): SocialPostKind {
  return hasService ? "service" : "result";
}
