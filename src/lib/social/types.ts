/**
 * Tipos do domínio social — camada de apresentação.
 *
 * O contrato completo (autorização, moderação, eventos) está em
 * `docs/CONTRATO-DOMINIO-MARCOU-SOCIAL.md`. Aqui ficam apenas as formas que a
 * interface consome, deliberadamente planas e sem campos privados: nenhum
 * telefone, e-mail, endereço exato ou dado de conta entra nestes tipos.
 *
 * Fonte de dados nesta entrega: demonstração isolada (ver
 * `docs/SOCIAL-EXPERIENCIA.md`). O schema social (#90–#95) ainda não existe no
 * banco; quando existir, `src/server/social.ts` passa a projetar estas mesmas
 * formas a partir das tabelas, sem a interface mudar.
 */

export const SOCIAL_POST_KINDS = [
  "result",
  "before_after",
  "service",
  "product",
  "portfolio",
  "news",
  "tip",
] as const;

export type SocialPostKind = (typeof SOCIAL_POST_KINDS)[number];

/** Formato da mídia, usado para reservar a área antes do carregamento. */
export const SOCIAL_MEDIA_ASPECTS = ["portrait", "square", "landscape"] as const;
export type SocialMediaAspect = (typeof SOCIAL_MEDIA_ASPECTS)[number];

export interface SocialCategory {
  slug: string;
  label: string;
}

export interface SocialAuthor {
  slug: string;
  displayName: string;
  category: SocialCategory;
  /** Frase curta de posicionamento (sem promessas ou números inventados). */
  headline?: string | null;
  city?: string | null;
  avatarUrl?: string | null;
  /** Quando o perfil público existe em `/p/<slug>`. */
  providerSlug?: string | null;
  /** Id do provider (follow/block/mute/report) — presente no caminho real. */
  providerId?: string | null;
}

export interface SocialMedia {
  url: string;
  alt: string;
  aspect: SocialMediaAspect;
  width?: number;
  height?: number;
}

export interface SocialServiceLink {
  id?: string | null;
  name: string;
  durationMinutes?: number | null;
  priceCents?: number | null;
  /** Presente quando o serviço real pode receber reserva (`/p/<slug>`). */
  bookableProviderSlug?: string | null;
}

export interface SocialPost {
  id: string;
  kind: SocialPostKind;
  author: SocialAuthor;
  caption: string;
  /** ISO 8601 em UTC. */
  createdAt: string;
  media: SocialMedia[];
  /** Par antes/depois; quando presente, `media` fica vazio. */
  beforeAfter?: { before: SocialMedia; after: SocialMedia } | null;
  service?: SocialServiceLink | null;
  productName?: string | null;
  /** Contadores exibidos como contexto editorial, nunca como ranking. */
  metrics: { likes: number; comments: number };
  featured?: boolean;
}

export interface SocialFeedCategory extends SocialCategory {
  count: number;
}

export interface SocialFeedPage {
  posts: SocialPost[];
  /** `null` quando não há próxima página. */
  nextCursor: string | null;
  total: number;
}
