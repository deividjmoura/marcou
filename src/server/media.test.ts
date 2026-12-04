import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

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

  it("valida a imagem e grava o path no bucket service-images (capa)", async () => {
    const { storage, from, query } = buildSupabase();
    query.maybeSingle.mockResolvedValue({ data: { cover_path: null }, error: null });
    const file = new File([new Uint8Array(10)], "cover.png", { type: "image/png" });

    await uploadProviderCover("provider-1", file);

    expect(mocks.inspectServiceImage).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      "image/png",
    );
    expect(storage.from).toHaveBeenCalledWith("service-images");
    const uploaded = storage.from("service-images").upload.mock.calls[0];
    expect(uploaded[0]).toMatch(/^providers\/provider-1\/cover\/[0-9a-f-]+\.png$/);
    expect(uploaded[2]).toMatchObject({ contentType: "image/png", upsert: false });
    expect(from).toHaveBeenCalledWith("providers");
  });

  it("retém a publicação quando o hook de inspeção (#104) rejeita", async () => {
    setMediaInspectionHook(async () => ({
      approved: false,
      reason: "OCR pendente de revisão.",
    }));
    const { storage } = buildSupabase();
    const file = new File([new Uint8Array(10)], "cover.png", { type: "image/png" });

    await expect(uploadProviderCover("provider-1", file)).rejects.toThrow(
      "OCR pendente de revisão.",
    );
    expect(storage.from("service-images").upload).not.toHaveBeenCalled();
  });

  it("remove a referência do banco antes de apagar o objeto", async () => {
    const { storage, from, query } = buildSupabase();
    query.maybeSingle.mockResolvedValue({
      data: { cover_path: "providers/provider-1/cover/x.png" },
      error: null,
    });

    await removeProviderCover("provider-1");

    expect(from).toHaveBeenCalledWith("providers");
    expect(storage.from("service-images").remove).toHaveBeenCalledWith([
      "providers/provider-1/cover/x.png",
    ]);
  });

  it("upload de service usa caminho services/{serviceId}", async () => {
    const { storage, query } = buildSupabase();
    query.maybeSingle.mockResolvedValue({ data: { image_path: null }, error: null });
    const file = new File([new Uint8Array(10)], "s.png", { type: "image/png" });

    await uploadMedia("service", "provider-1", file, "service-1");

    const uploaded = storage.from("service-images").upload.mock.calls[0];
    expect(uploaded[0]).toMatch(
      /^providers\/provider-1\/services\/service-1\/[0-9a-f-]+\.png$/,
    );
  });

  it("removeMedia sem path anterior não tenta deleção", async () => {
    const { storage, query } = buildSupabase();
    query.maybeSingle.mockResolvedValue({ data: { cover_path: null }, error: null });

    const result = await removeMedia("cover", "provider-1");

    expect(result.cleanupWarning).toBe(false);
    expect(storage.from("service-images").remove).not.toHaveBeenCalled();
  });
});
