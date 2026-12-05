import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  admin: vi.fn(),
  prepare: vi.fn(),
  log: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@/lib/social/media-admin", () => ({ socialMediaAdmin: mocks.admin }));
vi.mock("@/lib/social/media-inspection", () => ({ preparePostImage: mocks.prepare }));
vi.mock("./log", () => ({ logEvent: mocks.log }));

import { uploadPostMedia, removePostMedia, setMediaInspectionHook } from "./media";

const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const storagePath = `providers/${id}/posts/${id}/${id}.webp`;
const file = () => new File([new Uint8Array([1, 2])], "untrusted.png", { type: "image/png" });

function setup() {
  const read = vi.fn().mockResolvedValue({
    data: { id, kind: "result", status: "draft", provider_id: id },
    error: null,
  });
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: read };
  const getUser = vi.fn().mockResolvedValue({ data: { user: { id } }, error: null });
  mocks.client.mockResolvedValue({ auth: { getUser }, from: vi.fn().mockReturnValue(query) });
  const rpc = vi.fn().mockImplementation((name) =>
    Promise.resolve({ data: name === "reserve_social_media" ? [storagePath] : [], error: null }),
  );
  const upload = vi.fn().mockResolvedValue({ error: null });
  const remove = vi.fn().mockResolvedValue({ error: null });
  mocks.admin.mockReturnValue({
    rpc,
    storage: { from: vi.fn().mockReturnValue({ upload, remove }) },
  });
  mocks.prepare.mockResolvedValue({
    inspection: { approved: true },
    image: { bytes: new Uint8Array([5]), width: 800, height: 600, aspect: "landscape" },
  });
  return { read, getUser, rpc, upload, remove };
}

beforeEach(() => {
  vi.clearAllMocks();
  setMediaInspectionHook(async () => ({ approved: true }));
});

describe("mandatory posts media pipeline", () => {
  it("inspects bytes before reserving/uploading and derives actor from verified session", async () => {
    const { rpc, upload } = setup();
    await expect(uploadPostMedia(id, [file()], ["Resultado completo"])).resolves.toEqual({
      approved: true,
      cleanupWarning: false,
    });
    expect(mocks.prepare.mock.invocationCallOrder[0]).toBeLessThan(
      upload.mock.invocationCallOrder[0],
    );
    expect(rpc).toHaveBeenCalledWith("reserve_social_media", {
      p_actor: id,
      p_post: id,
      p_count: 1,
    });
    expect(upload).toHaveBeenCalledWith(
      storagePath,
      new Uint8Array([5]),
      expect.objectContaining({ contentType: "image/webp", upsert: false }),
    );
    expect(rpc.mock.calls[1][1].p_media[0]).toMatchObject({
      width: 800,
      height: 600,
      path: storagePath,
      alt: "Resultado completo",
    });
  });

  it.each(["contact_detected", "price_detected", "prohibited_text", "inspection_unavailable"] as const)(
    "holds %s without any public upload",
    async (reason) => {
      const { rpc, upload } = setup();
      mocks.prepare.mockResolvedValue({ inspection: { approved: false, reason } });
      await expect(uploadPostMedia(id, [file()], ["Resultado completo"])).resolves.toEqual({
        approved: false,
        reason,
      });
      expect(upload).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
      expect(mocks.log).toHaveBeenCalledWith("warn", "social_media_held", { reason });
    },
  );

  it("holds entire batch when only the second image is unsafe", async () => {
    const { upload } = setup();
    mocks.prepare
      .mockResolvedValueOnce({ inspection: { approved: true }, image: { bytes: new Uint8Array(1) } })
      .mockResolvedValueOnce({ inspection: { approved: false, reason: "contact_detected" } });
    await expect(
      uploadPostMedia(id, [file(), file()], ["Primeira imagem", "Segunda imagem"]),
    ).resolves.toMatchObject({ approved: false });
    expect(upload).not.toHaveBeenCalled();
  });

  it("does not run OCR or use privilege without authenticated ownership", async () => {
    const { read, getUser } = setup();
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    await expect(uploadPostMedia(id, [file()], ["Imagem completa"])).rejects.toThrow("Entre");
    getUser.mockResolvedValue({ data: { user: { id } }, error: null });
    read.mockResolvedValue({ data: null, error: null });
    await expect(uploadPostMedia(id, [file()], ["Imagem completa"])).rejects.toThrow("Rascunho");
    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it("enforces before-after and count/alt/type validation server-side", async () => {
    const { read } = setup();
    read.mockResolvedValue({ data: { kind: "before_after", status: "draft" }, error: null });
    await expect(uploadPostMedia(id, [file()], ["Imagem completa"])).rejects.toThrow("duas");
    await expect(uploadPostMedia(id, [], [])).rejects.toThrow();
    await expect(uploadPostMedia(id, [file()], ["curta"])).rejects.toThrow();
    await expect(uploadPostMedia(id, [{} as File], ["Imagem completa"])).rejects.toThrow();
    await expect(uploadPostMedia("bad", [file()], ["Imagem completa"])).rejects.toThrow();
    expect(mocks.prepare).not.toHaveBeenCalled();
  });

  it("preserves uploaded objects on ambiguous bind failure to avoid deleting committed references", async () => {
    const { rpc, remove } = setup();
    rpc
      .mockResolvedValueOnce({ data: [storagePath], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "private details" } });
    await expect(uploadPostMedia(id, [file()], ["Imagem completa"])).rejects.toThrow("concluir");
    expect(remove).not.toHaveBeenCalled();
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain("private details");
  });

  it("cleans partial uploads on upload failure", async () => {
    const { upload, remove } = setup();
    upload.mockResolvedValue({ error: { message: "private" } });
    await expect(uploadPostMedia(id, [file()], ["Imagem completa"])).rejects.toThrow();
    expect(remove).toHaveBeenCalledWith([storagePath]);
  });

  it("does not upload when reservation is unavailable", async () => {
    const { rpc, upload } = setup();
    rpc.mockResolvedValue({ data: null, error: true });
    await expect(uploadPostMedia(id, [file()], ["Imagem completa"])).rejects.toThrow("reservar");
    expect(upload).not.toHaveBeenCalled();
  });

  it("replacement keeps new reference and reports old cleanup failure", async () => {
    const { rpc, remove } = setup();
    rpc
      .mockResolvedValueOnce({ data: [storagePath], error: null })
      .mockResolvedValueOnce({
        data: [
          storagePath.replace(".webp", "0.webp"),
          `providers/${id}/posts/${id}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.webp`,
          "social/legacy.png",
        ],
        error: null,
      });
    remove.mockResolvedValue({ error: true });
    await expect(uploadPostMedia(id, [file()], ["Imagem completa"])).resolves.toEqual({
      approved: true,
      cleanupWarning: true,
    });
    expect(remove).toHaveBeenCalledWith([
      `providers/${id}/posts/${id}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.webp`,
    ]);
  });

  it("removes references using server-verified actor and never deletes first", async () => {
    const { rpc, remove } = setup();
    await removePostMedia(id);
    expect(rpc).toHaveBeenCalledWith("clear_social_media", { p_actor: id, p_post: id });
    expect(remove).not.toHaveBeenCalled();
  });

  it("remove fails closed without session or database permission", async () => {
    const { getUser, rpc } = setup();
    getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    await expect(removePostMedia(id)).rejects.toThrow("Entre");
    rpc.mockResolvedValue({ error: true });
    await expect(removePostMedia(id)).rejects.toThrow("remover");
  });
});
