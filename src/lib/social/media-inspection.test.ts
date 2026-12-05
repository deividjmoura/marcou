import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";

vi.mock("server-only", () => ({}));
const ocr = vi.hoisted(() => vi.fn());
vi.mock("./media-ocr", () => ({ recognizePostImage: ocr }));

import { preparePostImage } from "./media-inspection";

async function image(width = 400, height = 400) {
  const data = await sharp({
    create: { width, height, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  return new File([new Uint8Array(data)], "unsafe-filename.png", { type: "image/png" });
}

beforeEach(() => {
  ocr.mockReset();
});

describe("inspection fail closed", () => {
  it.each([NaN, undefined, 10])("holds low/invalid confidence %s", async (confidence) => {
    ocr.mockResolvedValue({ text: "uncertain text", confidence });
    expect((await preparePostImage(await image())).inspection).toEqual({
      approved: false,
      reason: "inspection_unavailable",
    });
  });

  it("retains on OCR timeout/error without forwarding message", async () => {
    ocr.mockRejectedValue(new Error("private extracted value"));
    expect(await preparePostImage(await image())).toEqual({
      inspection: { approved: false, reason: "inspection_unavailable" },
    });
  });

  it("allows no text only after successful OCR", async () => {
    ocr.mockResolvedValue({ text: "", confidence: 0 });
    expect((await preparePostImage(await image())).inspection).toEqual({ approved: true });
  });

  it("holds too-small or corrupt images before OCR", async () => {
    expect((await preparePostImage(await image(200, 200))).inspection.approved).toBe(false);
    const bytes = new Uint8Array(24);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
    bytes.set([73, 72, 68, 82], 12);
    new DataView(bytes.buffer).setUint32(16, 400);
    new DataView(bytes.buffer).setUint32(20, 400);
    expect(
      (await preparePostImage(new File([bytes], "invalid.png", { type: "image/png" })))
        .inspection.approved,
    ).toBe(false);
    expect(ocr).not.toHaveBeenCalled();
  });

  it("rejects oversized content before allocating the buffer", async () => {
    const f = { size: 5 * 1024 * 1024 + 1, arrayBuffer: vi.fn() } as unknown as File;
    await expect(preparePostImage(f)).rejects.toThrow("5 MiB");
    expect(f.arrayBuffer).not.toHaveBeenCalled();
  });

  it("normalizes a large image and strips GPS/EXIF metadata", async () => {
    const source = await sharp({
      create: { width: 3200, height: 1800, channels: 3, background: "white" },
    })
      .withExif({ IFD0: { Artist: "never public" } })
      .jpeg()
      .toBuffer();
    ocr.mockResolvedValue({ text: "", confidence: 0 });
    const result = await preparePostImage(
      new File([new Uint8Array(source)], "photo.jpg", { type: "image/jpeg" }),
    );
    expect(result.image!.width).toBe(2400);
    expect((await sharp(result.image!.bytes).metadata()).exif).toBeUndefined();
  });
});
