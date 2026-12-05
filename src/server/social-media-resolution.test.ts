import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({
  configured: vi.fn(),
  admin: vi.fn(),
  client: vi.fn(),
}));
vi.mock("@/lib/env", () => ({ isSupabaseConfigured: mocks.configured }));
vi.mock("@/lib/social/media-admin", () => ({ socialMediaAdmin: mocks.admin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));

import { getPostMediaDraft, getPublicPostMediaUrl } from "./social";

const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("MARCOU_SOCIAL_BACKEND_ENABLED", "true");
  mocks.configured.mockReturnValue(true);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("post media read boundaries", () => {
  it("does not access privilege when feature/config/input is invalid", async () => {
    vi.stubEnv("MARCOU_SOCIAL_BACKEND_ENABLED", "false");
    expect(await getPostMediaDraft(id)).toBe("unavailable");
    expect(await getPublicPostMediaUrl(id, 0)).toBeNull();
    vi.stubEnv("MARCOU_SOCIAL_BACKEND_ENABLED", "true");
    expect(await getPostMediaDraft("bad")).toBe("not_found");
    expect(await getPublicPostMediaUrl("bad", 0)).toBeNull();
    expect(await getPublicPostMediaUrl(id, 4)).toBeNull();
    expect(mocks.admin).not.toHaveBeenCalled();
    expect(mocks.client).not.toHaveBeenCalled();
  });

  it("resolves only canonical server-returned media paths", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: `providers/${id}/posts/${id}/${id}.webp`,
      error: null,
    });
    const getPublicUrl = vi
      .fn()
      .mockReturnValue({ data: { publicUrl: "https://example.test/object.webp" } });
    mocks.admin.mockReturnValue({
      rpc,
      storage: { from: vi.fn().mockReturnValue({ getPublicUrl }) },
    });
    expect(await getPublicPostMediaUrl(id, 0)).toBe("https://example.test/object.webp");
    rpc.mockResolvedValue({ data: "https://untrusted.test/image.webp", error: null });
    expect(await getPublicPostMediaUrl(id, 0)).toBeNull();
    rpc.mockResolvedValue({ data: null, error: true });
    expect(await getPublicPostMediaUrl(id, 0)).toBeNull();
    mocks.admin.mockImplementation(() => {
      throw new Error("private config");
    });
    expect(await getPublicPostMediaUrl(id, 0)).toBeNull();
  });

  it("derives authentication and draft visibility from server session and RLS", async () => {
    const getUser = vi.fn().mockResolvedValue({ data: { user: null }, error: null });
    const maybeSingle = vi.fn().mockResolvedValue({ data: { status: "draft" }, error: null });
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle,
    };
    mocks.client.mockResolvedValue({ auth: { getUser }, from: vi.fn().mockReturnValue(query) });
    expect(await getPostMediaDraft(id)).toBe("sign_in");
    getUser.mockResolvedValue({ data: { user: { id } }, error: null });
    expect(await getPostMediaDraft(id)).toBe("ready");
    maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(await getPostMediaDraft(id)).toBe("not_found");
    maybeSingle.mockResolvedValue({ data: null, error: true });
    expect(await getPostMediaDraft(id)).toBe("unavailable");
    mocks.client.mockRejectedValue(new Error("private network"));
    expect(await getPostMediaDraft(id)).toBe("unavailable");
  });
});
