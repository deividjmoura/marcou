import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";

vi.mock("server-only", () => ({}));
import { preparePostImage } from "./media-inspection";

async function image(text: string) {
  const bytes = await sharp(
    Buffer.from(
      `<svg width="1200" height="480"><rect width="1200" height="480" fill="white"/><text x="50" y="240" font-family="DejaVu Sans" font-size="70" fill="black">${text}</text></svg>`,
    ),
  )
    .png()
    .toBuffer();
  return new File([new Uint8Array(bytes)], "untrusted-name.svg", { type: "image/png" });
}

describe("local OCR actual bytes, with npm-bundled models and no network", () => {
  it.each([
    ["R$ 199,90", "price_detected"],
    ["47 99999-0000", "contact_detected"],
    ["PORNOGRAFIA", "prohibited_text"],
  ])(
    "holds prohibited image content before promotion (%s)",
    async (text, reason) => {
      const result = await preparePostImage(await image(text));
      expect(result.inspection).toEqual({ approved: false, reason });
      expect(result.image).toBeUndefined();
    },
    30_000,
  );

  it(
    "allows a clean image and emits canonical metadata-free WebP",
    async () => {
      const result = await preparePostImage(await image("CORTE FINALIZADO"));
      expect(result.inspection).toEqual({ approved: true });
      const metadata = await sharp(result.image!.bytes).metadata();
      expect(metadata.format).toBe("webp");
      expect(metadata.exif).toBeUndefined();
      expect(result.image!.width).toBe(1200);
    },
    30_000,
  );

  it("rejects spoofed MIME before decoding/OCR", async () => {
    const file = await image("TESTE");
    await expect(
      preparePostImage(new File([await file.arrayBuffer()], "image.jpg", { type: "image/jpeg" })),
    ).rejects.toThrow("formato");
  });
});
