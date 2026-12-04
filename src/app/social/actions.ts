"use server";

/**
 * Ações de engajamento e segurança do Marcou Social (Issues #93 e #103).
 *
 * Fail-closed: exigem flag `MARCOU_SOCIAL_BACKEND_ENABLED` (mesmo gate do
 * feed) e conta autenticada. A identidade é sempre a do cookie (createClient
 * com cookies do request) — nenhum userId/accountId é aceito do cliente;
 * alvos são provider id, post id ou comment id, e a autorização de negócio
 * fica nas RPCs security definer + RLS do banco.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { backendDecision } from "@/server/social";

export interface EngagementResult {
  ok: boolean;
  /** Mensagem curta para feedback acessível (aria-live). */
  message?: string;
  /** Estado devolvido pela RPC para reconciliar o otimista. */
  state?: Record<string, unknown>;
}

const COMMENT_BODY_SCHEMA = z
  .string()
  .transform((value) => value.trim())
  .pipe(
    z
      .string()
      .min(1, "Escreva um comentário antes de enviar.")
      .max(600, "Comentário excede o limite de 600 caracteres."),
  );

const REPORT_TARGET_KINDS = z.enum(["profile", "post", "comment"]);
const REPORT_REASONS = z.enum([
  "spam",
  "harassment",
  "inappropriate_content",
  "impersonation",
  "other",
]);

/** Tipos publicáveis sem mídia (pipeline de imagem é a #84). */
const TEXT_POST_KINDS = z.enum(["service", "news", "tip"]);
/** Gestão do próprio conteúdo; moderação (#105) tem status próprios. */
const OWNER_POST_STATUS = z.enum(["draft", "published", "archived"]);

async function actionContext(): Promise<
  { ok: false; result: EngagementResult } | { ok: true; supabase: Awaited<ReturnType<typeof createClient>> }
> {
  if (!backendDecision().enabled || !isSupabaseConfigured()) {
    return {
      ok: false,
      result: { ok: false, message: "A rede social real não está ativada neste ambiente." },
    };
  }

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data?.user?.id) {
    return {
      ok: false,
      result: { ok: false, message: "Entre na sua conta para interagir." },
    };
  }

  return { ok: true, supabase };
}

function failureToResult(error: unknown, fallback: string): EngagementResult {
  const text = String((error as Error)?.message ?? error ?? "");
  const known = [
    "autenticação necessária",
    "não disponível",
    "não suportado",
    "alvo não encontrado",
    "alvo indisponível",
    "conta não encontrada",
    "não é possível bloquear a própria conta",
    "não é possível silenciar a própria conta",
    "perfil não encontrado",
    "perfil profissional não encontrado",
    "tipo não disponível sem mídia",
    "legenda deve ter entre",
    "categoria não encontrada",
    "serviço não disponível para vínculo",
    "status não disponível para o titular",
    "publicação não encontrada",
    "publicação em moderação",
    "descrição excede o limite",
    "motivo não suportado",
    "tipo de alvo não suportado",
    "excede o limite",
  ].find((part) => text.includes(part));
  return { ok: false, message: known ?? fallback };
}

function revalidateSocial() {
  revalidatePath("/social", "layout");
}

export async function toggleLikeAction(postId: string): Promise<EngagementResult> {
  const parsed = z.string().uuid().safeParse(postId);
  if (!parsed.success) {
    return { ok: false, message: "Publicação inválida." };
  }
  const context = await actionContext();
  if (!context.ok) return context.result;

  try {
    const { data, error } = await context.supabase.rpc("toggle_social_reaction", {
      p_post_id: postId,
      p_kind: "like",
    });
    if (error) return failureToResult(error, "Não foi possível registrar a curtida.");
    revalidateSocial();
    return { ok: true, state: (data ?? {}) as Record<string, unknown> };
  } catch (error) {
    return failureToResult(error, "Não foi possível registrar a curtida.");
  }
}

export async function toggleSaveAction(postId: string): Promise<EngagementResult> {
  const parsed = z.string().uuid().safeParse(postId);
  if (!parsed.success) {
    return { ok: false, message: "Publicação inválida." };
  }
  const context = await actionContext();
  if (!context.ok) return context.result;

  try {
    const { data, error } = await context.supabase.rpc("toggle_social_save", {
      p_post_id: postId,
    });
    if (error) return failureToResult(error, "Não foi possível salvar a publicação.");
    revalidateSocial();
    return { ok: true, state: (data ?? {}) as Record<string, unknown> };
  } catch (error) {
    return failureToResult(error, "Não foi possível salvar a publicação.");
  }
}

export async function toggleFollowAction(providerId: string): Promise<EngagementResult> {
  const parsed = z.string().uuid().safeParse(providerId);
  if (!parsed.success) {
    return { ok: false, message: "Perfil inválido." };
  }
  const context = await actionContext();
  if (!context.ok) return context.result;

  try {
    const { data, error } = await context.supabase.rpc("toggle_social_follow", {
      p_provider_id: providerId,
    });
    if (error) return failureToResult(error, "Não foi possível seguir o perfil.");
    revalidateSocial();
    return { ok: true, state: (data ?? {}) as Record<string, unknown> };
  } catch (error) {
    return failureToResult(error, "Não foi possível seguir o perfil.");
  }
}

export async function submitCommentAction(
  postId: string,
  body: string,
): Promise<EngagementResult> {
  const parsedPost = z.string().uuid().safeParse(postId);
  const parsedBody = COMMENT_BODY_SCHEMA.safeParse(body);
  if (!parsedPost.success) {
    return { ok: false, message: "Publicação inválida." };
  }
  if (!parsedBody.success) {
    return { ok: false, message: parsedBody.error.issues[0]?.message ?? "Comentário inválido." };
  }
  const context = await actionContext();
  if (!context.ok) return context.result;

  try {
    const { data, error } = await context.supabase.rpc("add_social_comment", {
      p_post_id: postId,
      p_body: parsedBody.data,
    });
    if (error) return failureToResult(error, "Não foi possível publicar o comentário.");
    revalidateSocial();
    return { ok: true, state: (data ?? {}) as Record<string, unknown> };
  } catch (error) {
    return failureToResult(error, "Não foi possível publicar o comentário.");
  }
}

export async function removeCommentAction(commentId: string): Promise<EngagementResult> {
  const parsed = z.string().uuid().safeParse(commentId);
  if (!parsed.success) {
    return { ok: false, message: "Comentário inválido." };
  }
  const context = await actionContext();
  if (!context.ok) return context.result;

  try {
    const { error } = await context.supabase.rpc("remove_social_comment", {
      p_comment_id: commentId,
    });
    if (error) return failureToResult(error, "Não foi possível remover o comentário.");
    revalidateSocial();
    return { ok: true };
  } catch (error) {
    return failureToResult(error, "Não foi possível remover o comentário.");
  }
}

export async function toggleBlockAction(providerId: string): Promise<EngagementResult> {
  const parsed = z.string().uuid().safeParse(providerId);
  if (!parsed.success) {
    return { ok: false, message: "Perfil inválido." };
  }
  const context = await actionContext();
  if (!context.ok) return context.result;

  try {
    const { data, error } = await context.supabase.rpc("toggle_social_block_for_provider", {
      p_provider_id: providerId,
    });
    if (error) return failureToResult(error, "Não foi possível atualizar o bloqueio.");
    revalidateSocial();
    return { ok: true, state: (data ?? {}) as Record<string, unknown> };
  } catch (error) {
    return failureToResult(error, "Não foi possível atualizar o bloqueio.");
  }
}

export async function setMuteAction(
  providerId: string,
  muted: boolean,
): Promise<EngagementResult> {
  const parsed = z.string().uuid().safeParse(providerId);
  if (!parsed.success) {
    return { ok: false, message: "Perfil inválido." };
  }
  const context = await actionContext();
  if (!context.ok) return context.result;

  try {
    const { data, error } = await context.supabase.rpc("set_social_mute_for_provider", {
      p_provider_id: providerId,
      p_muted: muted,
    });
    if (error) return failureToResult(error, "Não foi possível atualizar o silêncio.");
    revalidateSocial();
    return { ok: true, state: (data ?? {}) as Record<string, unknown> };
  } catch (error) {
    return failureToResult(error, "Não foi possível atualizar o silêncio.");
  }
}

export async function reportAction(
  targetKind: "profile" | "post" | "comment",
  targetId: string,
  reason: string,
  description: string | null,
): Promise<EngagementResult> {
  const parsedKind = REPORT_TARGET_KINDS.safeParse(targetKind);
  const parsedReason = REPORT_REASONS.safeParse(reason);
  const parsedId = z.string().uuid().safeParse(targetId);
  if (!parsedKind.success || !parsedReason.success || !parsedId.success) {
    return { ok: false, message: "Dados de denúncia inválidos." };
  }
  const trimmed = (description ?? "").trim();
  if (trimmed.length > 1000) {
    return { ok: false, message: "Descrição excede o limite de 1000 caracteres." };
  }
  const context = await actionContext();
  if (!context.ok) return context.result;

  try {
    const { data, error } = await context.supabase.rpc("create_social_report", {
      p_target_kind: targetKind,
      p_target_id: targetId,
      p_reason: reason,
      p_description: trimmed.length > 0 ? trimmed : null,
    });
    if (error) return failureToResult(error, "Não foi possível registrar a denúncia.");
    revalidateSocial();
    return { ok: true, state: (data ?? {}) as Record<string, unknown> };
  } catch (error) {
    return failureToResult(error, "Não foi possível registrar a denúncia.");
  }
}

export async function createPostAction(
  kind: string,
  caption: string,
  serviceId: string | null,
  categorySlug: string | null,
): Promise<EngagementResult> {
  const parsedKind = TEXT_POST_KINDS.safeParse(kind);
  const parsedService = serviceId ? z.string().uuid().safeParse(serviceId) : null;
  const trimmed = caption.trim();
  if (!parsedKind.success) {
    return { ok: false, message: "Tipo não disponível sem mídia (em breve com o pipeline de imagens)." };
  }
  if (parsedService && !parsedService.success) {
    return { ok: false, message: "Serviço inválido." };
  }
  if (trimmed.length < 12 || trimmed.length > 600) {
    return { ok: false, message: "Legenda deve ter entre 12 e 600 caracteres." };
  }
  const context = await actionContext();
  if (!context.ok) return context.result;

  try {
    const { data, error } = await context.supabase.rpc("create_social_post", {
      p_kind: kind,
      p_caption: trimmed,
      p_service_id: serviceId ?? null,
      p_category_slug: categorySlug ?? null,
    });
    if (error) return failureToResult(error, "Não foi possível publicar.");
    revalidateSocial();
    return { ok: true, state: (data ?? {}) as Record<string, unknown> };
  } catch (error) {
    return failureToResult(error, "Não foi possível publicar.");
  }
}

export async function setPostStatusAction(
  postId: string,
  status: string,
): Promise<EngagementResult> {
  const parsedPost = z.string().uuid().safeParse(postId);
  const parsedStatus = OWNER_POST_STATUS.safeParse(status);
  if (!parsedPost.success) {
    return { ok: false, message: "Publicação inválida." };
  }
  if (!parsedStatus.success) {
    return { ok: false, message: "Status não disponível para o titular." };
  }
  const context = await actionContext();
  if (!context.ok) return context.result;

  try {
    const { data, error } = await context.supabase.rpc("set_social_post_status", {
      p_post_id: postId,
      p_status: status,
    });
    if (error) return failureToResult(error, "Não foi possível atualizar a publicação.");
    revalidateSocial();
    return { ok: true, state: (data ?? {}) as Record<string, unknown> };
  } catch (error) {
    return failureToResult(error, "Não foi possível atualizar a publicação.");
  }
}
