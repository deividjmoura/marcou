/**
 * Foto do prestador — delega ao pipeline unificado de mídia (#84).
 * A lógica de upload/validação/cleanup vive em `src/server/media.ts`.
 */
export { uploadProviderAvatar, removeProviderAvatar } from "./media";
export type { ProviderAvatarMutationResult } from "./media";
