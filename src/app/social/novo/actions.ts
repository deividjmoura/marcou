"use server";

import { backendDecision } from "@/server/social";
import { isSupabaseConfigured } from "@/lib/env";
import { uploadPostMedia, removePostMedia } from "@/server/media";

export type MediaActionState = { status: "idle" | "success" | "error"; message: string };

/** Integration contract for #91: existing owned draft, multipart images + alt text only. */
export async function savePostMediaAction(_state: MediaActionState, form: FormData): Promise<MediaActionState> {
  if (!backendDecision().enabled || !isSupabaseConfigured()) return { status: "error", message: "Envio indisponível. Tente novamente mais tarde." };
  try {
    const result = await uploadPostMedia(String(form.get("postId") ?? ""), form.getAll("images") as File[], form.getAll("alt") as string[]);
    if (!result.approved) return { status: "error", message: "Imagem retida: remova contatos, preços ou conteúdo proibido. Se a inspeção estiver indisponível, tente novamente." };
    return { status: "success", message: result.cleanupWarning ? "Imagens vinculadas ao rascunho. Limpeza anterior pendente." : "Imagens inspecionadas e vinculadas ao rascunho. O post ainda não foi publicado." };
  } catch {
    return { status: "error", message: "Não foi possível enviar. Confira as imagens (JPEG, PNG ou WebP, 5 MiB, 240–4096 px) e tente novamente." };
  }
}

export async function clearPostMediaAction(_state: MediaActionState, form: FormData): Promise<MediaActionState> {
  if (!backendDecision().enabled || !isSupabaseConfigured()) return { status: "error", message: "Remoção indisponível." };
  try {
    await removePostMedia(String(form.get("postId") ?? ""));
    return { status: "success", message: "Imagens removidas do rascunho." };
  } catch {
    return { status: "error", message: "Não foi possível remover. Tente novamente." };
  }
}
