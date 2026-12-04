/**
 * Contrato de engajamento social (Issue #90) — camada pura, sem I/O.
 *
 * Espelha as constraints e RPCs criadas por
 * `supabase/migrations/20261204100000_social_engagement_schema.sql` para que
 * cliente e servidor compartilhem as mesmas mensagens e limites antes de
 * qualquer chamada de rede. A fonte de verdade continua sendo o banco; esta
 * camada apenas evita enviar ao servidor o que já se sabe ser inválido.
 *
 * Regras do contrato (`docs/CONTRATO-DOMINIO-MARCOU-SOCIAL.md`):
 *   * o ator é sempre `auth.uid()` no servidor — nunca um id enviado pelo
 *     cliente;
 *   * engajamento só existe sobre publicação publicada de perfil publicado;
 *   * repetição idempotente não duplica follow/reação/salvo;
 *   * contadores vêm do banco (transacionais e recontáveis), nunca do cliente.
 */

export const SOCIAL_REACTION_KINDS = ["like"] as const;
export type SocialReactionKind = (typeof SOCIAL_REACTION_KINDS)[number];

export const COMMENT_MIN_LENGTH = 1;
export const COMMENT_MAX_LENGTH = 600;

/** Resultado de `toggle_social_reaction(post_id, kind)`. */
export interface SocialReactionToggleResult {
  active: boolean;
  likeCount: number;
}

/** Resultado de `toggle_social_save(post_id)`. */
export interface SocialSaveToggleResult {
  saved: boolean;
}

/** Resultado de `toggle_social_follow(provider_id)`. */
export interface SocialFollowToggleResult {
  following: boolean;
  followerCount: number;
}

/** Resultado de `add_social_comment` / `remove_social_comment`. */
export interface SocialCommentMutationResult {
  commentId?: string;
  commentCount: number;
}

/** Página de `get_public_social_comments(post_id, cursor, limit)`. */
export interface SocialCommentPage {
  items: SocialComment[];
  hasMore: boolean;
}

/** Projeção pública mínima de um comentário — nunca userId, e-mail ou telefone. */
export interface SocialComment {
  id: string;
  body: string;
  createdAt: string;
  authorName: string;
}

export type CommentValidation =
  | { valid: true; body: string }
  | { valid: false; error: string };

/**
 * Normaliza e valida o corpo de comentário com as mesmas regras do banco
 * (`char_length(btrim(body)) between 1 and 600`).
 */
export function validateCommentBody(raw: string): CommentValidation {
  const body = (raw ?? "").trim();
  if (body.length < COMMENT_MIN_LENGTH) {
    return { valid: false, error: "Escreva um comentário antes de enviar." };
  }
  if (body.length > COMMENT_MAX_LENGTH) {
    return {
      valid: false,
      error: `O comentário deve ter até ${COMMENT_MAX_LENGTH} caracteres.`,
    };
  }
  return { valid: true, body };
}

/**
 * Restringe o tipo de reação ao catálogo do banco. Qualquer valor fora de
 * `like` é rejeitado antes da chamada — o banco também recusa via CHECK.
 */
export function isSupportedReactionKind(kind: string): kind is SocialReactionKind {
  return (SOCIAL_REACTION_KINDS as readonly string[]).includes(kind);
}

/**
 * Cursor de comentários: aceita apenas UUID válido (o banco trata cursor
 * inválido como primeira página; aqui eliminamos o valor antes da chamada).
 */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** UUID v4/v7 canônico (minúsculas ou maiúsculas). */
export function isValidUuid(candidate: string | null | undefined): boolean {
  if (!candidate) return false;
  return UUID_PATTERN.test(candidate);
}

export function isCommentCursor(candidate: string | null | undefined): boolean {
  return isValidUuid(candidate);
}
