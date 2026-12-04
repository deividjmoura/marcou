import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  MEDIA_VARIANT_MAX_DIMENSION,
  generateMediaVariant,
  isCanonicalMediaPath,
  optimizedMediaPath,
  optimizedMediaUrl,
} from "./media-variants";

async function fixture(format: "png" | "jpeg" | "webp", width = 2000, height = 1200) {
  const pipeline = sharp({
    create: { width, height, channels: 3, background: "#3b82f6" },
  });
  if (format === "png") return pipeline.png().toBuffer();
  if (format === "jpeg") return pipeline.jpeg().toBuffer();
  return pipeline.webp().toBuffer();
}

async function dimensions(bytes: Uint8Array) {
  const metadata = await sharp(bytes).metadata();
  return { width: metadata.width, height: metadata.height };
}

describe("media-variants: variante otimizada de mídia (#84)", () => {
  it("reduz a dimensão da imagem para o máximo configurado sem ampliar", async () => {
    const original = await fixture("png", 2000, 1200);

    const variant = await generateMediaVariant(new Uint8Array(original), "image/png");

    const { width, height } = await dimensions(variant);
    expect(width).toBe(MEDIA_VARIANT_MAX_DIMENSION);
    expect(height).toBeLessThanOrEqual(MEDIA_VARIANT_MAX_DIMENSION);
    expect(variant.byteLength).toBeLessThan(original.byteLength);
  });

  it("não amplia imagens menores que o limite", async () => {
    const original = await fixture("png", 800, 600);

    const variant = await generateMediaVariant(new Uint8Array(original), "image/png");

    const { width, height } = await dimensions(variant);
    expect(width).toBe(800);
    expect(height).toBe(600);
  });

  it("gera variante em JPEG e WebP na mesma extensão", async () => {
    const jpeg = await fixture("jpeg");
    const webp = await fixture("webp");

    const jpegVariant = await generateMediaVariant(new Uint8Array(jpeg), "image/jpeg");
    const webpVariant = await generateMediaVariant(new Uint8Array(webp), "image/webp");

    const jpegMeta = await sharp(jpegVariant).metadata();
    const webpMeta = await sharp(webpVariant).metadata();
    expect(jpegMeta.format).toBe("jpeg");
    expect(webpMeta.format).toBe("webp");
    expect(jpegVariant.byteLength).toBeLessThan(jpeg.byteLength);
    expect(webpVariant.byteLength).toBeLessThan(webp.byteLength);
  });

  it("rejeita bytes que não são imagem válida", async () => {
    await expect(
      generateMediaVariant(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), "image/png"),
    ).rejects.toThrow();
  });

  it("deriva o caminho da variante com o segmento optimized/", () => {
    expect(
      optimizedMediaPath("providers/11111111-1111-4111-8111-111111111111/cover/11111111-1111-4111-8111-111111111111.png"),
    ).toBe("providers/11111111-1111-4111-8111-111111111111/cover/optimized/11111111-1111-4111-8111-111111111111.png");
    expect(
      optimizedMediaPath(
        "providers/11111111-1111-4111-8111-111111111111/services/22222222-2222-4222-8222-222222222222/22222222-2222-4222-8222-222222222222.webp",
      ),
    ).toBe(
      "providers/11111111-1111-4111-8111-111111111111/services/22222222-2222-4222-8222-222222222222/optimized/22222222-2222-4222-8222-222222222222.webp",
    );
  });

  it("rejeita caminho que não segue a gramática canônica", () => {
    expect(() => optimizedMediaPath("providers/11111111-1111-4111-8111-111111111111/cover/x.png")).toThrow(
      /Caminho de mídia inválido/,
    );
    expect(() => optimizedMediaPath("https://exemplo.com/a.png")).toThrow(
      /Caminho de mídia inválido/,
    );
  });

  it("URL tolerante serve a variante para caminhos canônicos e o original para mídia legada", () => {
    const canonical =
      "providers/11111111-1111-4111-8111-111111111111/cover/11111111-1111-4111-8111-111111111111.png";
    expect(optimizedMediaUrl(canonical)).toBe(
      "providers/11111111-1111-4111-8111-111111111111/cover/optimized/11111111-1111-4111-8111-111111111111.png",
    );
    // Mídia anterior ao pipeline (caminho não canônico): sem variante, o
    // original é servido — a leitura não quebra.
    expect(optimizedMediaUrl("providers/11111111-1111-4111-8111-111111111111/cover/legado.png")).toBe(
      "providers/11111111-1111-4111-8111-111111111111/cover/legado.png",
    );
    expect(optimizedMediaUrl(null)).toBe("");
  });

  it("valida a gramática canônica", () => {
    expect(isCanonicalMediaPath("providers/11111111-1111-4111-8111-111111111111/avatar/11111111-1111-4111-8111-111111111111.jpg")).toBe(true);
    expect(isCanonicalMediaPath("providers/11111111-1111-4111-8111-111111111111/cover/optimized/11111111-1111-4111-8111-111111111111.jpg")).toBe(false);
    expect(isCanonicalMediaPath("qualquer/outro/caminho.png")).toBe(false);
  });
});
