/**
 * Imagem de serviço — delega ao pipeline unificado de mídia (#84).
 * A lógica de upload/validação/cleanup vive em `src/server/media.ts`.
 */
export { uploadServiceImage, removeServiceImage } from "./media";
export type { ServiceImageMutationResult } from "./media";
