import type {
  SocialMediaAspect,
  SocialPostKind,
} from "@/lib/social/types";

/** Rótulos, intenção e gramática visual de cada tipo de publicação. */
export interface SocialKindMeta {
  kind: SocialPostKind;
  label: string;
  /** Texto curto que aparece no selo do card. */
  shortLabel: string;
  description: string;
  /** Exige mídia para fazer sentido (não publicamos "resultado" sem imagem). */
  requiresMedia: boolean;
  /** Glifo simples, sem dependência de biblioteca de ícones. */
  glyph: string;
}

export const SOCIAL_KIND_META: Record<SocialPostKind, SocialKindMeta> = {
  result: {
    kind: "result",
    label: "Resultado de um trabalho",
    shortLabel: "Resultado",
    description: "Mostre o trabalho final, do jeito que o cliente recebeu.",
    requiresMedia: true,
    glyph: "◆",
  },
  before_after: {
    kind: "before_after",
    label: "Antes e depois",
    shortLabel: "Antes e depois",
    description: "Duas imagens, o mesmo enquadramento, a transformação clara.",
    requiresMedia: true,
    glyph: "◑",
  },
  service: {
    kind: "service",
    label: "Divulgação de serviço",
    shortLabel: "Serviço",
    description: "Apresente um serviço com o que está incluso e para quem é.",
    requiresMedia: false,
    glyph: "✦",
  },
  product: {
    kind: "product",
    label: "Divulgação de produto",
    shortLabel: "Produto",
    description: "Mostre um produto próprio, sem preço estampado na imagem.",
    requiresMedia: true,
    glyph: "▣",
  },
  portfolio: {
    kind: "portfolio",
    label: "Portfólio",
    shortLabel: "Portfólio",
    description: "Um recorte do seu repertório profissional.",
    requiresMedia: true,
    glyph: "▤",
  },
  news: {
    kind: "news",
    label: "Novidade",
    shortLabel: "Novidade",
    description: "Mudança de horário, novo espaço, agenda aberta.",
    requiresMedia: false,
    glyph: "◈",
  },
  tip: {
    kind: "tip",
    label: "Dica ou conteúdo",
    shortLabel: "Dica",
    description: "Conhecimento profissional em texto curto e útil.",
    requiresMedia: false,
    glyph: "✳",
  },
};

export const SOCIAL_KIND_LIST: SocialKindMeta[] = Object.values(SOCIAL_KIND_META);

export function socialKindMeta(kind: SocialPostKind): SocialKindMeta {
  return SOCIAL_KIND_META[kind];
}

/** Rótulo de proporção para reservar espaço e evitar salto de layout. */
export const SOCIAL_ASPECT_RATIO: Record<SocialMediaAspect, string> = {
  portrait: "4 / 5",
  square: "1 / 1",
  landscape: "16 / 10",
};

/** Classes CSS por proporção (media queries de layout usam isto). */
export const SOCIAL_ASPECT_CLASS: Record<SocialMediaAspect, string> = {
  portrait: "aspectPortrait",
  square: "aspectSquare",
  landscape: "aspectLandscape",
};
