import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ admin: vi.fn(), log: vi.fn() }));
vi.mock("./media-admin", () => ({ socialMediaAdmin: mocks.admin }));
vi.mock("@/server/log", () => ({ logEvent: mocks.log }));

import { reconcileOrphanSocialMedia } from "./media-reconciliation";

describe("internal reconciliation", () => {
  it("deletes via Storage API only after DB claim and logs aggregate counts only", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        { bucket_id: "service-images", storage_path: "one" },
        { bucket_id: "social-media", storage_path: "two" },
      ],
      error: null,
    });
    const remove = vi
      .fn()
      .mockResolvedValueOnce({ error: null })
      .mockRejectedValueOnce(new Error("private diagnostic"));
    mocks.admin.mockReturnValue({ rpc, storage: { from: vi.fn().mockReturnValue({ remove }) } });

    expect(await reconcileOrphanSocialMedia()).toEqual({ removed: 1, failed: 1 });
    expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(remove.mock.invocationCallOrder[0]);
    expect(mocks.log).toHaveBeenCalledWith("info", "social_media_reconciled", {
      removed: 1,
      failed: 1,
    });
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain("diagnostic");
  });

  it("never deletes when claiming is unavailable", async () => {
    const remove = vi.fn();
    mocks.admin.mockReturnValue({
      rpc: vi.fn().mockResolvedValue({ data: null, error: true }),
      storage: { from: vi.fn().mockReturnValue({ remove }) },
    });
    await expect(reconcileOrphanSocialMedia()).rejects.toThrow("reconciliation_failed");
    expect(remove).not.toHaveBeenCalled();
  });
});
