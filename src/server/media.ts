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
import { generateMediaVariant, optimizedMediaPath } from "./media-variants";

export type MediaKind = "avatar" | "cover" | "service";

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
  kind: MediaKind,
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

function mediaPath(kind: MediaKind, providerId: string, serviceId?: string): string {
  if (kind === "service") {
    if (!serviceId) throw new Error("ServiceId é obrigatório para imagem de serviço.");
    return `providers/${providerId}/services/${serviceId}/${crypto.randomUUID()}`;
  }
  return `providers/${providerId}/${kind}/${crypto.randomUUID()}`;
}

/**
 * Caminhos de cleanup: original + variante otimizada derivada. Caminhos que
 * não seguem a gramática canônica (resíduos antigos fora do contrato) limpam
 * só o original — o cleanup nunca falha por causa de um caminho residual.
 */
function companionObjectPaths(canonicalPath: string): string[] {
  try {
    return [canonicalPath, optimizedMediaPath(canonicalPath)];
  } catch {
    return [canonicalPath];
  }
}

/**
 * Upload unificado. Validação + caminho gerado server-side + RLS como boundary
 * final de ownership. O cliente nunca fornece o path.
 */
export async function uploadMedia(
  kind: MediaKind,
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

  // Variante otimizada: a referência no banco só é atualizada depois que a
  // variante está no Storage — uma referência nunca fica sem sua variante.
  // Falha na geração/envio apaga o original enviado e aborta o upload.
  const variantPath = optimizedMediaPath(path);
  let variantBytes: Uint8Array;
  try {
    variantBytes = await generateMediaVariant(bytes, metadata.mime);
  } catch (error) {
    await supabase.storage
      .from("service-images")
      .remove([path])
      .catch(() => undefined);
    const reason = error instanceof Error ? error.message : "falha inesperada";
    throw new Error(
      `A imagem foi enviada, mas a variante otimizada não pôde ser gerada: ${reason}`,
    );
  }
  const { error: variantUploadError } = await supabase.storage
    .from("service-images")
    .upload(variantPath, variantBytes, {
      contentType: metadata.mime,
      cacheControl: "31536000",
      upsert: false,
    });
  if (variantUploadError) {
    await supabase.storage
      .from("service-images")
      .remove([path])
      .catch(() => undefined);
    throw new Error("A imagem foi enviada, mas a variante otimizada não pôde ser enviada.");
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
    // Substituição: limpa o original anterior e a variante derivada dele.
    const { error } = await supabase.storage
      .from("service-images")
      .remove(companionObjectPaths(previousPath));
    cleanupWarning = Boolean(error);
  }
  return { cleanupWarning };
}

/** Remove a referência no banco primeiro; falha de deleção de objeto gera só órfão. */
export async function removeMedia(
  kind: MediaKind,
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

  const { error } = await supabase.storage
    .from("service-images")
    .remove(companionObjectPaths(previousPath));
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
