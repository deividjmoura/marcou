/**
 * Variantes otimizadas de mídia (Issue #84).
 *
 * Toda mídia que passa pelo pipeline único (`src/server/media.ts`) gera,
 * além do objeto original, uma variante otimizada: redimensionada para a
 * dimensão máxima `MEDIA_VARIANT_MAX_DIMENSION` (sem ampliar imagens menores)
 * e recomprimida na mesma extensão. A variante é armazenada no mesmo bucket,
 * no caminho derivado `optimizedMediaPath`, e os URLs públicos apontam para
 * ela — o original permanece como fonte de qualidade e para regenerações.
 *
 * A geração usa sharp (server-side, nunca no navegador). Formatos: os mesmos
 * do validador (JPEG/PNG/WebP).
 */
import sharp from "sharp";

export const MEDIA_VARIANT_MAX_DIMENSION = 1280;
export const MEDIA_VARIANT_QUALITY = 80;

/** Caminho canônico: `providers/{provider}/{avatar|cover|services/{svc}}/{uuid}.{ext}`. */
const CANONICAL_MEDIA_PATH =
  /^providers\/[0-9a-f-]{36}\/(?:avatar|cover|services\/[0-9a-f-]{36})\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](?:jpg|png|webp)$/i;

export function isCanonicalMediaPath(value: string): boolean {
  return CANONICAL_MEDIA_PATH.test(value);
}

/**
 * Deriva o caminho da variante otimizada a partir do caminho canônico:
 * `providers/{p}/{kind}/{uuid}.{ext}` →
 * `providers/{p}/{kind}/optimized/{uuid}.{ext}`.
 *
 * A transformação é determinística: a variante de uma referência sempre tem
 * o mesmo caminho, de modo que o cleanup de substituição/remoção acha o
 * objeto correspondente sem registro adicional no banco.
 */
export function optimizedMediaPath(canonicalPath: string): string {
  if (!isCanonicalMediaPath(canonicalPath)) {
    throw new Error("Caminho de mídia inválido para derivar a variante otimizada.");
  }
  return canonicalPath.replace(/([^/]+)$/, "optimized/$1");
}

/**
 * Deriva o caminho da variante para exposição em URL, tolerante a mídia
 * legada. Caminhos canônicos apontam para a variante; caminhos que não
 * seguem a gramática canônica (mídia anterior ao pipeline) não possuem
 * variante e são servidos pelo original — a leitura nunca quebra por
 * falta de variante.
 */
export function optimizedMediaUrl(canonicalPath: string | null | undefined): string {
  if (!canonicalPath) {
    return canonicalPath ?? "";
  }
  return isCanonicalMediaPath(canonicalPath)
    ? optimizedMediaPath(canonicalPath)
    : canonicalPath;
}

/**
 * Gera a variante otimizada a partir dos bytes já validados.
 * O formato de saída é o mesmo da entrada (JPEG/PNG/WebP).
 */
export async function generateMediaVariant(
  bytes: Uint8Array,
  mime: string,
): Promise<Uint8Array> {
  const resized = sharp(bytes, { failOn: "error" }).resize({
    width: MEDIA_VARIANT_MAX_DIMENSION,
    height: MEDIA_VARIANT_MAX_DIMENSION,
    fit: "inside",
    withoutEnlargement: true,
  });

  if (mime === "image/jpeg") {
    return new Uint8Array(
      await resized.jpeg({ quality: MEDIA_VARIANT_QUALITY, mozjpeg: true }).toBuffer(),
    );
  }
  if (mime === "image/png") {
    return new Uint8Array(await resized.png({ compressionLevel: 9 }).toBuffer());
  }
  if (mime === "image/webp") {
    return new Uint8Array(
      await resized.webp({ quality: MEDIA_VARIANT_QUALITY }).toBuffer(),
    );
  }
  throw new Error(`Formato de imagem sem suporte para variante: ${mime}.`);
}
