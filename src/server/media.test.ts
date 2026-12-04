import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  inspectServiceImage: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: mocks.createClient,
}));
vi.mock("./service-image-validation", () => ({
  inspectServiceImage: mocks.inspectServiceImage,
  SERVICE_IMAGE_MAX_BYTES: 5242880,
  SERVICE_IMAGE_MAX_DIMENSION: 4096,
  SERVICE_IMAGE_MAX_PIXELS: 16000000,
}));

import {
  uploadMedia,
  removeMedia,
  uploadProviderCover,
  removeProviderCover,
  setMediaInspectionHook,
} from "./media";

function pngMetadata() {
  return { mime: "image/png", extension: "png", width: 20, height: 10 };
}

/** PNG real (decodável pelo sharp), para a geração da variante funcionar. */
async function validPngFile() {
  const bytes = new Uint8Array(
    await sharp({
      create: { width: 20, height: 10, channels: 3, background: "#ffffff" },
    })
      .png()
      .toBuffer(),
  );
  return new File([bytes], "cover.png", { type: "image/png" });
}

/** Ids com gramática canônica (UUID), como o banco exige para os caminhos. */
const PROVIDER_ID = "11111111-1111-4111-8111-111111111111";
const SERVICE_ID = "22222222-2222-4222-8222-222222222222";

function buildSupabase() {
  const storage = {
    from: vi.fn().mockReturnValue({
      upload: vi.fn().mockResolvedValue({ error: null }),
      remove: vi.fn().mockResolvedValue({ error: null }),
      getPublicUrl: vi.fn().mockReturnValue({ data: { publicUrl: "url" } }),
    }),
  };
  const updateChain: Record<string, unknown> = {};
  updateChain.eq = vi.fn().mockImplementation(() => updateChain);
  updateChain.select = vi.fn().mockReturnValue({
    maybeSingle: vi.fn().mockResolvedValue({ data: { id: "ok" }, error: null }),
  });
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnValue(updateChain),
    maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
  };
  const from = vi.fn().mockReturnValue(query);
  const client = { storage, from };
  mocks.createClient.mockResolvedValue(client);
  return { storage, from, query };
}

describe("pipeline unificado de mídia (#84)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.inspectServiceImage.mockReturnValue(pngMetadata());
    setMediaInspectionHook(async () => ({ approved: true }));
  });

  it("valida a imagem, grava o original e a variante otimizada (capa)", async () => {
    const { storage, from, query } = buildSupabase();
    query.maybeSingle.mockResolvedValue({ data: { cover_path: null }, error: null });
    const file = await validPngFile();

    await uploadProviderCover(PROVIDER_ID, file);

    expect(mocks.inspectServiceImage).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      "image/png",
    );
    expect(storage.from).toHaveBeenCalledWith("service-images");
    const uploads = storage.from("service-images").upload.mock.calls;
    expect(uploads).toHaveLength(2);
    expect(uploads[0][0]).toMatch(
      /^providers\/11111111-1111-4111-8111-111111111111\/cover\/[0-9a-f-]+\.png$/,
    );
    expect(uploads[0][2]).toMatchObject({ contentType: "image/png", upsert: false });
    expect(uploads[1][0]).toMatch(
      /^providers\/11111111-1111-4111-8111-111111111111\/cover\/optimized\/[0-9a-f-]+\.png$/,
    );
    expect(from).toHaveBeenCalledWith("providers");
  });

  it("retém a publicação quando o hook de inspeção (#104) rejeita", async () => {
    setMediaInspectionHook(async () => ({
      approved: false,
      reason: "OCR pendente de revisão.",
    }));
    const { storage } = buildSupabase();
    const file = new File([new Uint8Array(10)], "cover.png", { type: "image/png" });

    await expect(uploadProviderCover("11111111-1111-4111-8111-111111111111", file)).rejects.toThrow(
      "OCR pendente de revisão.",
    );
    expect(storage.from("service-images").upload).not.toHaveBeenCalled();
  });

  it("remove a referência do banco antes de apagar o original e a variante", async () => {
    const { storage, from, query } = buildSupabase();
    const previousPath = `providers/${PROVIDER_ID}/cover/11111111-1111-4111-8111-111111111111.png`;
    query.maybeSingle.mockResolvedValue({
      data: { cover_path: previousPath },
      error: null,
    });

    await removeProviderCover(PROVIDER_ID);

    expect(from).toHaveBeenCalledWith("providers");
    expect(storage.from("service-images").remove).toHaveBeenCalledWith([
      previousPath,
      `providers/${PROVIDER_ID}/cover/optimized/11111111-1111-4111-8111-111111111111.png`,
    ]);
  });

  it("limpa só o original quando o caminho residual não tem gramática canônica", async () => {
    const { storage, query } = buildSupabase();
    query.maybeSingle.mockResolvedValue({
      data: { cover_path: "providers/11111111-1111-4111-8111-111111111111/cover/x.png" },
      error: null,
    });

    const result = await removeMedia("cover", "11111111-1111-4111-8111-111111111111");

    expect(result.cleanupWarning).toBe(false);
    expect(storage.from("service-images").remove).toHaveBeenCalledWith([
      "providers/11111111-1111-4111-8111-111111111111/cover/x.png",
    ]);
  });

  it("aborta o upload e limpa o original quando a variante não pode ser gerada", async () => {
    const { storage, query } = buildSupabase();
    query.maybeSingle.mockResolvedValue({ data: { cover_path: null }, error: null });
    const file = new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])], "cover.png", {
      type: "image/png",
    });

    await expect(uploadProviderCover(PROVIDER_ID, file)).rejects.toThrow(
      /variante otimizada não pôde ser gerada/,
    );
    expect(storage.from("service-images").remove).toHaveBeenCalledTimes(1);
    expect(storage.from("service-images").upload).toHaveBeenCalledTimes(1);
  });

  it("substituição limpa o original e a variante anteriores", async () => {
    const { storage, query } = buildSupabase();
    const previousPath = "providers/11111111-1111-4111-8111-111111111111/cover/22222222-2222-4222-8222-222222222222.png";
    query.maybeSingle.mockResolvedValue({
      data: { cover_path: previousPath },
      error: null,
    });
    const file = await validPngFile();

    await uploadProviderCover("11111111-1111-4111-8111-111111111111", file);

    expect(storage.from("service-images").remove).toHaveBeenCalledWith([
      previousPath,
      `providers/11111111-1111-4111-8111-111111111111/cover/optimized/22222222-2222-4222-8222-222222222222.png`,
    ]);
  });

  it("upload de service usa caminho services/{serviceId} e sua variante", async () => {
    const { storage, query } = buildSupabase();
    query.maybeSingle.mockResolvedValue({ data: { image_path: null }, error: null });
    const file = await validPngFile();

    await uploadMedia("service", "11111111-1111-4111-8111-111111111111", file, "22222222-2222-4222-8222-222222222222");

    const uploads = storage.from("service-images").upload.mock.calls;
    expect(uploads[0][0]).toMatch(
      /^providers\/11111111-1111-4111-8111-111111111111\/services\/22222222-2222-4222-8222-222222222222\/[0-9a-f-]+\.png$/,
    );
    expect(uploads[1][0]).toMatch(
      /^providers\/11111111-1111-4111-8111-111111111111\/services\/22222222-2222-4222-8222-222222222222\/optimized\/[0-9a-f-]+\.png$/,
    );
  });

  it("removeMedia sem path anterior não tenta deleção", async () => {
    const { storage, query } = buildSupabase();
    query.maybeSingle.mockResolvedValue({ data: { cover_path: null }, error: null });

    const result = await removeMedia("cover", "11111111-1111-4111-8111-111111111111");

    expect(result.cleanupWarning).toBe(false);
    expect(storage.from("service-images").remove).not.toHaveBeenCalled();
  });
});
