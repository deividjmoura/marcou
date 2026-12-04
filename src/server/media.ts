import "server-only";

// Posts add a mandatory byte-aware inspection below. The legacy hook remains
// unchanged/permissive for avatar, cover and service (coordination with #199).

/**
 * Pipeline unificado de mídia (Issue #84).
 *
 * Avatar, capa e imagem de serviço compartilham UM único fluxo server-side:
 * validação real de MIME (mágicas de bytes, não do `type` do File), tamanho,
 * dimensões e extensão; caminho gerado pelo servidor (nunca enviado pelo cliente);
 * ownership enforcement via RLS do Storage; substituição/remoção com cleanup do
 * objeto anterior; e hook de inspeção (#104) antes de promover a mídia.
 *
 * O validador de imagem é o `inspectServiceImage` já existente (JPEG/PNG/WebP,
 * 5 MiB, 4096 px por lado, 16 MP, SVG bloqueado) — absorvido, não duplicado.
 *
 * O hook de inspeção (#104 — OCR/phone/price) é DELIBERADOMENTE vazio por
 * enquanto: a estrutura existe para que a Frente B (OCR) plugue a lógica de
 * retenção de publicação antes que a mídia seja exibida publicamente. Até lá,
 * a mídia aprova sem bloqueio, mantendo o comportamento atual.
 */
import { createClient } from "@/lib/supabase/server";
import { inspectServiceImage } from "./service-image-validation";

type LegacyMediaKind = "avatar" | "cover" | "service";
export type MediaKind = LegacyMediaKind | "post";

export interface MediaMutationResult {
  cleanupWarning: boolean;
}

export interface MediaInspectionContext {
  kind: MediaKind;
  providerId: string;
  serviceId?: string;
  /** MIME real detectado a partir dos bytes (ex.: "image/png"). */
  mime: string;
  width: number;
  height: number;
}

export interface MediaInspectionResult {
  approved: boolean;
  /** Motivo da retenção, quando `approved` é false. */
  reason?: string;
}

/**
 * Hook de inspeção pré-publicação (Issue #104).
 *
 * PONTO DE EXTENSÃO para a Frente B (OCR/phone/price): quando a regra de
 * retenção de publicação estiver implementada, a lógica entra aqui via
 * `setMediaInspectionHook`. Por enquanto retorna aprovado, de modo que a
 * pipeline de mídia (#84) já esteja no ar sem bloquear o fluxo. A interface
 * `MediaInspectionContext` é o contrato.
 */
export async function defaultMediaInspection(): Promise<MediaInspectionResult> {
  return { approved: true };
}

let mediaInspectionHook: (
  context: MediaInspectionContext,
) => Promise<MediaInspectionResult> = defaultMediaInspection;

/** Registra o hook de inspeção de mídia (usado pela Frente B/OCR em #104). */
export function setMediaInspectionHook(
  hook: (context: MediaInspectionContext) => Promise<MediaInspectionResult>,
): void {
  mediaInspectionHook = hook;
}

export async function runMediaInspection(
  context: MediaInspectionContext,
): Promise<MediaInspectionResult> {
  return mediaInspectionHook(context);
}

async function getCurrentMediaPath(
  supabase: Awaited<ReturnType<typeof createClient>>,
  kind: LegacyMediaKind,
  providerId: string,
  serviceId?: string,
): Promise<string | null> {
  if (kind === "service") {
    if (!serviceId) throw new Error("ServiceId é obrigatório para imagem de serviço.");
    const { data, error } = await supabase
      .from("services")
      .select("image_path")
      .eq("id", serviceId)
      .eq("provider_id", providerId)
      .maybeSingle();
    if (error) throw new Error("Não foi possível localizar o serviço.");
    if (!data) throw new Error("Serviço não encontrado.");
    return (data.image_path as string | null) ?? null;
  }

  const { data, error } = await supabase
    .from("providers")
    .select(kind === "avatar" ? "avatar_path" : "cover_path")
    .eq("id", providerId)
    .maybeSingle();
  if (error) throw new Error("Não foi possível localizar o perfil profissional.");
  if (!data) throw new Error("Perfil profissional não encontrado.");
  const row = data as Record<string, unknown>;
  return ((row[kind === "avatar" ? "avatar_path" : "cover_path"] as string | null) ?? null);
}

function mediaPath(kind: LegacyMediaKind, providerId: string, serviceId?: string): string {
  if (kind === "service") {
    if (!serviceId) throw new Error("ServiceId é obrigatório para imagem de serviço.");
    return `providers/${providerId}/services/${serviceId}/${crypto.randomUUID()}`;
  }
  return `providers/${providerId}/${kind}/${crypto.randomUUID()}`;
}

/**
 * Upload unificado. Validação + caminho gerado server-side + RLS como boundary
 * final de ownership. O cliente nunca fornece o path.
 */
export async function uploadMedia(
  kind: LegacyMediaKind,
  providerId: string,
  file: File,
  serviceId?: string,
): Promise<MediaMutationResult> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const metadata = inspectServiceImage(bytes, file.type);

  const inspection = await runMediaInspection({
    kind,
    providerId,
    serviceId,
    mime: metadata.mime,
    width: metadata.width,
    height: metadata.height,
  });
  if (!inspection.approved) {
    throw new Error(inspection.reason ?? "A imagem não pode ser publicada.");
  }

  const supabase = await createClient();
  const previousPath = await getCurrentMediaPath(supabase, kind, providerId, serviceId);
  const path = `${mediaPath(kind, providerId, serviceId)}.${metadata.extension}`;

  const { error: uploadError } = await supabase.storage
    .from("service-images")
    .upload(path, bytes, {
      contentType: metadata.mime,
      cacheControl: "31536000",
      upsert: false,
    });
  if (uploadError) {
    throw new Error("Não foi possível enviar a imagem. Tente novamente.");
  }

  const column = kind === "avatar" ? "avatar_path" : kind === "cover" ? "cover_path" : "image_path";
  const { data: updated, error: updateError } =
    kind === "service"
      ? await supabase
          .from("services")
          .update({ image_path: path })
          .eq("id", serviceId as string)
          .eq("provider_id", providerId)
          .select("id")
          .maybeSingle()
      : await supabase
          .from("providers")
          .update({ [column]: path })
          .eq("id", providerId)
          .select("id")
          .maybeSingle();

  if (updateError || !updated) {
    await supabase.storage.from("service-images").remove([path]).catch(() => undefined);
    throw new Error("A imagem foi enviada, mas não foi possível vinculá-la.");
  }

  let cleanupWarning = false;
  if (previousPath && previousPath !== path) {
    const { error } = await supabase.storage.from("service-images").remove([previousPath]);
    cleanupWarning = Boolean(error);
  }
  return { cleanupWarning };
}

/** Remove a referência no banco primeiro; falha de deleção de objeto gera só órfão. */
export async function removeMedia(
  kind: LegacyMediaKind,
  providerId: string,
  serviceId?: string,
): Promise<MediaMutationResult> {
  const supabase = await createClient();
  const previousPath = await getCurrentMediaPath(supabase, kind, providerId, serviceId);
  if (!previousPath) return { cleanupWarning: false };

  const column = kind === "avatar" ? "avatar_path" : kind === "cover" ? "cover_path" : "image_path";
  const { data: updated, error: updateError } =
    kind === "service"
      ? await supabase
          .from("services")
          .update({ image_path: null })
          .eq("id", serviceId as string)
          .eq("provider_id", providerId)
          .select("id")
          .maybeSingle()
      : await supabase
          .from("providers")
          .update({ [column]: null })
          .eq("id", providerId)
          .select("id")
          .maybeSingle();

  if (updateError || !updated) {
    throw new Error("Não foi possível remover a imagem.");
  }

  const { error } = await supabase.storage.from("service-images").remove([previousPath]);
  return { cleanupWarning: Boolean(error) };
}

export type ProviderAvatarMutationResult = MediaMutationResult;
export type ProviderCoverMutationResult = MediaMutationResult;
export type ServiceImageMutationResult = MediaMutationResult;

/** Foto do prestador. */
export async function uploadProviderAvatar(
  providerId: string,
  file: File,
): Promise<ProviderAvatarMutationResult> {
  return uploadMedia("avatar", providerId, file);
}

export async function removeProviderAvatar(
  providerId: string,
): Promise<ProviderAvatarMutationResult> {
  return removeMedia("avatar", providerId);
}

/** Capa (banner) do prestador. */
export async function uploadProviderCover(
  providerId: string,
  file: File,
): Promise<ProviderCoverMutationResult> {
  return uploadMedia("cover", providerId, file);
}

export async function removeProviderCover(
  providerId: string,
): Promise<ProviderCoverMutationResult> {
  return removeMedia("cover", providerId);
}

/** Imagem de serviço. */
export async function uploadServiceImage(
  providerId: string,
  serviceId: string,
  file: File,
): Promise<ServiceImageMutationResult> {
  return uploadMedia("service", providerId, file, serviceId);
}

export async function removeServiceImage(
  providerId: string,
  serviceId: string,
): Promise<ServiceImageMutationResult> {
  return removeMedia("service", providerId, serviceId);
}

/** Posts: mandatory byte-aware inspection is separate from the permissive legacy hook. */
export async function uploadPostMedia(postId: string, files: File[], alternatives: string[]): Promise<
  | { approved: false; reason: import("@/lib/social/media-policy").InspectionReason }
  | { approved: true; cleanupWarning: boolean }
> {
  const { z } = await import("zod");
  z.uuid().parse(postId);
  z.array(z.string().trim().min(6).max(160)).min(1).max(4).parse(alternatives);
  if (files.length !== alternatives.length || files.some((f) => !(f instanceof File))) {
    throw new Error("Selecione de uma a quatro imagens com descrição.");
  }
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) throw new Error("Entre na sua conta para enviar imagens.");
  // Authorization before any expensive decoding/OCR; never trust a client provider id.
  const { data: post, error: postError } = await supabase.from("social_posts")
    .select("id, provider_id, kind, status, providers!inner(owner_id)").eq("id", postId).maybeSingle();
  if (postError || !post || post.status !== "draft") throw new Error("Rascunho não encontrado.");
  if (post.kind === "before_after" && files.length !== 2) throw new Error("Envie exatamente duas imagens.");

  const { inspectRecognizedText } = await import("@/lib/social/media-policy");
  for (const alternative of alternatives) {
    const inspection = inspectRecognizedText(alternative);
    if (!inspection.approved) return inspection;
  }
  const { logEvent } = await import("./log");
  const prepared: import("@/lib/social/media-inspection").PreparedPostImage[] = [];
  // Inspect the whole batch before uploading even its first object.
  for (const file of files) {
    const result = await runPostMediaInspection(file);
    if (!result.inspection.approved || !result.image) {
      const reason = result.inspection.approved ? "inspection_unavailable" : result.inspection.reason;
      logEvent("warn", "social_media_held", { reason });
      return { approved: false, reason };
    }
    prepared.push(result.image);
  }
  const { socialMediaAdmin } = await import("@/lib/social/media-admin");
  const admin = socialMediaAdmin();
  const { data: paths, error: reserveError } = await admin.rpc("reserve_social_media", {
    p_actor: user.id, p_post: postId, p_count: files.length,
  });
  if (reserveError || !Array.isArray(paths) || paths.length !== files.length || paths.some((p) => typeof p !== "string")) {
    throw new Error("Não foi possível reservar o envio. Tente novamente.");
  }
  let bindingAttempted = false;
  try {
    for (let index = 0; index < prepared.length; index++) {
      const { error } = await admin.storage.from("service-images").upload(paths[index], prepared[index].bytes, {
        contentType: "image/webp", cacheControl: "3600", upsert: false,
      });
      if (error) throw new Error("Falha ao enviar a imagem.");
    }
    bindingAttempted = true;
    const { data: previous, error } = await admin.rpc("attach_social_media", {
      p_actor: user.id, p_post: postId,
      p_media: prepared.map((image, i) => ({ path: paths[i], width: image.width, height: image.height,
        aspect: image.aspect, alt: alternatives[i].trim() })),
    });
    if (error) throw new Error("Falha ao vincular as imagens.");
    // Legacy private objects are handled by reconciliation; never guess their bucket.
    // Existing rows predate inspection and may contain arbitrary paths. Never
    // let a forged old reference turn this cleanup into a privileged delete.
    const prefix = `providers/${post.provider_id}/posts/${postId}/`;
    const old = Array.isArray(previous) ? previous.filter((p): p is string => typeof p === "string" && p.startsWith(prefix) &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/.test(p.slice(prefix.length))) : [];
    let cleanupWarning = Array.isArray(previous) && previous.length > old.length;
    if (old.length) {
      const { error: cleanupError } = await admin.storage.from("service-images").remove(old).catch(() => ({ error: true }));
      cleanupWarning = cleanupWarning || Boolean(cleanupError);
    }
    logEvent("info", "social_media_attached", { count: prepared.length, cleanupWarning });
    return { approved: true, cleanupWarning };
  } catch {
    // A lost RPC response may hide a committed attachment. Never delete those
    // objects speculatively: reconciliation will decide from actual references.
    if (!bindingAttempted) await admin.storage.from("service-images").remove(paths).catch(() => undefined);
    logEvent("warn", "social_media_upload_failed");
    throw new Error("Não foi possível concluir o envio. Tente novamente.");
  }
}

/** Clear references atomically, then let the internal reconciler delete stale objects. */
export async function removePostMedia(postId: string): Promise<void> {
  const { z } = await import("zod");
  z.uuid().parse(postId);
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) throw new Error("Entre na sua conta.");
  const { socialMediaAdmin } = await import("@/lib/social/media-admin");
  const { error: removeError } = await socialMediaAdmin().rpc("clear_social_media", { p_actor: user.id, p_post: postId });
  if (removeError) throw new Error("Não foi possível remover as imagens.");
}

/** Byte-aware posts hook; cannot be replaced by the permissive legacy setter. */
export async function runPostMediaInspection(file: File) {
  const { preparePostImage } = await import("@/lib/social/media-inspection");
  return preparePostImage(file);
}
