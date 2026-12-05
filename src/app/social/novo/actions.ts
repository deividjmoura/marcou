"use server";

import { revalidatePath } from "next/cache";
import { backendDecision } from "@/server/social";
import { isSupabaseConfigured } from "@/lib/env";
import { RATE_LIMIT_POLICIES, retryAfterMessage } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { uploadPostMedia, removePostMedia } from "@/server/media";
import { enforceRateLimit } from "@/server/rate-limit";

export type MediaActionState = { status: "idle" | "success" | "error"; message: string };

async function mediaRateLimitGuard(): Promise<MediaActionState | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data?.user?.id) {
    return { status: "error", message: "Entre na sua conta para gerenciar as imagens." };
  }
  const limit = await enforceRateLimit(RATE_LIMIT_POLICIES.socialMedia, {
    identifier: data.user.id,
  });
  if (!limit.allowed) {
    return { status: "error", message: retryAfterMessage(limit.retryAfterSeconds) };
  }
  return null;
}

/** Integration contract for #91/#84: existing owned draft, multipart images + alt text only. */
export async function savePostMediaAction(
  _state: MediaActionState,
  form: FormData,
): Promise<MediaActionState> {
  if (!backendDecision().enabled || !isSupabaseConfigured()) {
    return { status: "error", message: "Envio indisponível. Tente novamente mais tarde." };
  }
  const guard = await mediaRateLimitGuard();
  if (guard) return guard;
  try {
    const result = await uploadPostMedia(
      String(form.get("postId") ?? ""),
      form.getAll("images") as File[],
      form.getAll("alt") as string[],
    );
    if (!result.approved) {
      return {
        status: "error",
        message:
          "Imagem retida: remova contatos, preços ou conteúdo proibido. Se a inspeção estiver indisponível, tente novamente.",
      };
    }
    revalidatePath("/social", "layout");
    return {
      status: "success",
      message: result.cleanupWarning
        ? "Imagens vinculadas ao rascunho. Limpeza anterior pendente."
        : "Imagens inspecionadas e vinculadas ao rascunho. O post ainda não foi publicado.",
    };
  } catch {
    return {
      status: "error",
      message:
        "Não foi possível enviar. Confira as imagens (JPEG, PNG ou WebP, 5 MiB, 240–4096 px) e tente novamente.",
    };
  }
}

export async function clearPostMediaAction(
  _state: MediaActionState,
  form: FormData,
): Promise<MediaActionState> {
  if (!backendDecision().enabled || !isSupabaseConfigured()) {
    return { status: "error", message: "Remoção indisponível." };
  }
  const guard = await mediaRateLimitGuard();
  if (guard) return guard;
  try {
    await removePostMedia(String(form.get("postId") ?? ""));
    revalidatePath("/social", "layout");
    return { status: "success", message: "Imagens removidas do rascunho." };
  } catch {
    return { status: "error", message: "Não foi possível remover. Tente novamente." };
  }
}
