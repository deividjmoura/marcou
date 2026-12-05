import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  remove: vi.fn(),
  deleteUser: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: mocks.createClient,
}));
vi.mock("@/server/log", () => ({
  logEvent: vi.fn(),
}));

import {
  ACCOUNT_DELETE_CONFIRMATION,
  AccountDeletionError,
  PROVIDER_CLOSURE_CONFIRMATION,
  closeOwnedProvider,
  deleteOwnAccount,
} from "./account-deletion";

describe("account-deletion server module (ALTO-03)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key-test";

    mocks.remove.mockResolvedValue({ data: [], error: null });
    mocks.deleteUser.mockResolvedValue({ data: {}, error: null });
    mocks.createClient.mockReturnValue({
      rpc: mocks.rpc,
      storage: {
        from: () => ({ remove: mocks.remove }),
      },
      auth: {
        admin: {
          deleteUser: mocks.deleteUser,
        },
      },
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("falha fechado quando SUPABASE_SERVICE_ROLE_KEY não está configurada", async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await expect(closeOwnedProvider("owner-1")).rejects.toMatchObject({
      code: "not_configured",
    });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("encerra estabelecimento, remove mídias de service-images e social-media e retorna resumo", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        providerId: "prov-1",
        providerSlug: "studio-ana",
        cancelledBookings: 2,
        serviceImagePaths: [
          "providers/prov-1/avatar/a.webp",
          "providers/prov-1/avatar/optimized/a.webp",
        ],
        socialMediaPaths: ["providers/prov-1/posts/p-1/0-x.webp"],
      },
      error: null,
    });

    const summary = await closeOwnedProvider("owner-1");
    expect(mocks.rpc).toHaveBeenCalledWith("prepare_provider_closure", {
      p_owner_id: "owner-1",
    });
    expect(mocks.remove).toHaveBeenCalledTimes(2);
    expect(summary).toEqual({
      providerId: "prov-1",
      providerSlug: "studio-ana",
      cancelledBookings: 2,
      storageCleanupWarning: false,
    });
    expect(PROVIDER_CLOSURE_CONFIRMATION).toBe("ENCERRAR ESTABELECIMENTO");
  });

  it("exclui conta completa: prepara vínculos, limpa Storage e remove auth.users", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        userId: "user-1",
        hadProvider: true,
        cancelledProviderBookings: 1,
        cancelledCustomerBookings: 2,
        anonymizedCustomerBookings: 3,
        serviceImagePaths: ["providers/prov-1/cover/c.webp"],
        socialMediaPaths: [],
      },
      error: null,
    });

    const summary = await deleteOwnAccount("user-1");
    expect(mocks.rpc).toHaveBeenCalledWith("prepare_account_deletion", {
      p_user_id: "user-1",
    });
    expect(mocks.deleteUser).toHaveBeenCalledWith("user-1");
    expect(summary).toEqual({
      hadProvider: true,
      cancelledProviderBookings: 1,
      cancelledCustomerBookings: 2,
      anonymizedCustomerBookings: 3,
      storageCleanupWarning: false,
    });
    expect(ACCOUNT_DELETE_CONFIRMATION).toBe("EXCLUIR MINHA CONTA");
  });

  it("sinaliza auth_delete_failed sem expor erro interno quando deleteUser falha", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        userId: "user-1",
        hadProvider: false,
        cancelledProviderBookings: 0,
        cancelledCustomerBookings: 0,
        anonymizedCustomerBookings: 0,
        serviceImagePaths: [],
        socialMediaPaths: [],
      },
      error: null,
    });
    mocks.deleteUser.mockResolvedValue({
      data: null,
      error: { status: 500, message: "internal_gotrue_failure" },
    });

    await expect(deleteOwnAccount("user-1")).rejects.toBeInstanceOf(
      AccountDeletionError,
    );
  });
});
