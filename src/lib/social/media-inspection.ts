import "server-only";
import sharp from "sharp";
import { inspectServiceImage, SERVICE_IMAGE_MAX_BYTES } from "@/server/service-image-validation";
import { recognizePostImage } from "./media-ocr";
import { inspectRecognizedText, type PostInspection } from "./media-policy";

export interface PreparedPostImage {
  bytes: Uint8Array;
  width: number;
  height: number;
  aspect: "portrait" | "square" | "landscape";
}

/** Decode, strip EXIF/GPS, normalize orientation, optimize, then inspect the exact public bytes. */
export async function preparePostImage(
  file: File,
): Promise<{ inspection: PostInspection; image?: PreparedPostImage }> {
  if (file.size > SERVICE_IMAGE_MAX_BYTES) throw new Error("Imagem excede 5 MiB.");
  const original = new Uint8Array(await file.arrayBuffer());
  inspectServiceImage(original, file.type);
  try {
    const decoder = sharp(original, { limitInputPixels: 16_000_000, failOn: "warning" });
    const metadata = await decoder.metadata();
    if ((metadata.pages ?? 1) !== 1) throw new Error("animated_image");
    const { data, info } = await decoder
      .rotate()
      .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
    if (info.width < 240 || info.height < 240) throw new Error("image_too_small");
    const recognized = await recognizePostImage(data);
    if (
      !Number.isFinite(recognized.confidence) ||
      (recognized.text.trim() && recognized.confidence < 60)
    ) {
      return { inspection: { approved: false, reason: "inspection_unavailable" } };
    }
    const inspection = inspectRecognizedText(recognized.text);
    const ratio = info.width / info.height;
    return {
      inspection,
      ...(inspection.approved
        ? {
            image: {
              bytes: data,
              width: info.width,
              height: info.height,
              aspect: ratio < 0.9 ? "portrait" : ratio > 1.25 ? "landscape" : "square",
            },
          }
        : {}),
    };
  } catch {
    return { inspection: { approved: false, reason: "inspection_unavailable" } };
  }
}
