/**
 * Contrato de listas de conexões e estado de follow (Issue #92) — camada
 * pura, sem I/O. Espelha as RPCs criadas por
 * `supabase/migrations/20261204130000_social_follow_lists.sql`.
 *
 * Regras de privacidade do contrato de domínio:
 *   * a lista de seguidores de um provider publicado é projeção pública
 *     mínima — nunca expõe o uuid da conta (cursor opaco md5);
 *   * a lista "seguindo" é privada do próprio titular (`auth.uid()` no
 *     servidor); nenhum parâmetro de usuário é aceito do cliente;
 *   * contadores de follow são derivados por count(*) no banco — nunca
 *     enviados pelo cliente.
 */

export const FOLLOW_LIST_DEFAULT_LIMIT = 20;
export const FOLLOW_LIST_MAX_LIMIT = 50;

/** Item da lista pública de seguidores (`get_public_provider_followers`). */
export interface SocialFollower {
  displayName: string;
  /** Slug do provider do seguidor, quando ele tem perfil publicado próprio. */
  providerSlug: string | null;
  /** Caminho de avatar no bucket privado, quando aplicável. */
  avatarPath: string | null;
  followedAt: string;
  /** Token opaco de continuação (digest md5; nunca o uuid da conta). */
  cursor: string;
}

export interface SocialFollowersPage {
  items: SocialFollower[];
  hasMore: boolean;
  followerCount: number;
}

/** Item da lista privada "seguindo" (`get_account_following`). */
export interface SocialFollowingItem {
  providerId: string;
  slug: string;
  displayName: string;
  avatarPath: string | null;
  /** Falso quando o provider deixou de estar publicado após o follow. */
  isPublished: boolean;
  followedAt: string;
}

export interface SocialFollowingPage {
  items: SocialFollowingItem[];
  hasMore: boolean;
}

/** Estado para botões em perfil/cards (`get_social_follow_state`). */
export interface SocialFollowState {
  following: boolean;
  followerCount: number;
}

/**
 * Espelha o clamp do banco (`greatest(1, least(coalesce(limit, 20), 50))`) —
 * evita enviar ao servidor um limite que já se sabe fora da janela.
 */
export function clampFollowListLimit(raw: number | null | undefined): number {
  if (raw === null || raw === undefined) return FOLLOW_LIST_DEFAULT_LIMIT;
  const value = Number(raw);
  if (!Number.isFinite(value)) return FOLLOW_LIST_DEFAULT_LIMIT;
  return Math.max(1, Math.min(Math.trunc(value), FOLLOW_LIST_MAX_LIMIT));
}

const OPAQUE_CURSOR_PATTERN = /^[0-9a-f]{32}$/;

/**
 * Cursor público de seguidores: digest md5 de 32 hex (opaco por decisão —
 * nunca o uuid da conta). Qualquer outro valor cai na primeira página no
 * banco; aqui é filtrado antes da chamada.
 */
export function isFollowersCursor(candidate: string | null | undefined): boolean {
  if (!candidate) return false;
  return OPAQUE_CURSOR_PATTERN.test(candidate);
}
