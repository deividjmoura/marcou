import { beforeEach, describe, expect, it, vi } from "vitest";
import { RATE_LIMIT_POLICIES } from "@/lib/rate-limit";

const mocks = vi.hoisted(() => ({
  configured: vi.fn(),
  getUser: vi.fn(),
  signOut: vi.fn(),
  enforceRateLimit: vi.fn(),
  closeOwnedProvider: vi.fn(),
  deleteOwnAccount: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/env", () => ({ isSupabaseConfigured: mocks.configured }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: mocks.getUser,
      signOut: mocks.signOut,
    },
  }),
}));
vi.mock("@/server/rate-limit", () => ({
  enforceRateLimit: mocks.enforceRateLimit,
}));
vi.mock("@/server/account-deletion", () => ({
  ACCOUNT_DELETE_CONFIRMATION: "EXCLUIR MINHA CONTA",
  PROVIDER_CLOSURE_CONFIRMATION: "ENCERRAR ESTABELECIMENTO",
  AccountDeletionError: class AccountDeletionError extends Error {},
  closeOwnedProvider: mocks.closeOwnedProvider,
  deleteOwnAccount: mocks.deleteOwnAccount,
}));

import {
  closeProviderFromAccountAction,
  deleteAccountAction,
} from "./actions";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.configured.mockReturnValue(true);
  mocks.getUser.mockResolvedValue({ data: { user: { id: "user-lgpd" } } });
  mocks.signOut.mockResolvedValue({});
  mocks.enforceRateLimit.mockResolvedValue({
    allowed: true,
    retryAfterSeconds: 0,
    skipped: false,
  });
  mocks.redirect.mockImplementation((target: string) => {
    throw new Error(`NEXT_REDIRECT:${target}`);
  });
});

describe("minha-conta actions (ALTO-03 LGPD)", () => {
  it("exige frase exata de confirmação antes de encerrar estabelecimento ou conta", async () => {
    const badProviderForm = new FormData();
    badProviderForm.set("confirmation", "encerrar");
    const providerRes = await closeProviderFromAccountAction({}, badProviderForm);
    expect(providerRes.error).toContain("ENCERRAR ESTABELECIMENTO");
    expect(mocks.closeOwnedProvider).not.toHaveBeenCalled();

    const badAccountForm = new FormData();
    badAccountForm.set("confirmation", "excluir");
    const accountRes = await deleteAccountAction({}, badAccountForm);
    expect(accountRes.error).toContain("EXCLUIR MINHA CONTA");
    expect(mocks.deleteOwnAccount).not.toHaveBeenCalled();
  });

  it("aplica rate limit dedicado antes da operação destrutiva", async () => {
    mocks.enforceRateLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 300,
      skipped: false,
    });
    const form = new FormData();
    form.set("confirmation", "EXCLUIR MINHA CONTA");
    const res = await deleteAccountAction({}, form);
    expect(mocks.enforceRateLimit).toHaveBeenCalledWith(
      RATE_LIMIT_POLICIES.accountDeletion,
      { identifier: "user-lgpd" },
    );
    expect(res.error).toContain("Tente novamente em 5 min");
    expect(mocks.deleteOwnAccount).not.toHaveBeenCalled();
  });

  it("encerra estabelecimento mantendo a conta pessoal ativa", async () => {
    mocks.closeOwnedProvider.mockResolvedValue({
      providerId: "prov-1",
      providerSlug: "studio-ana",
      cancelledBookings: 2,
      storageCleanupWarning: false,
    });
    const form = new FormData();
    form.set("confirmation", "ENCERRAR ESTABELECIMENTO");
    const res = await closeProviderFromAccountAction({}, form);
    expect(mocks.closeOwnedProvider).toHaveBeenCalledWith("user-lgpd");
    expect(res.success).toContain("2 reserva(s) futura(s) foram canceladas");
  });

  it("exclui a conta do titular autenticado, encerra sessão e redireciona para login", async () => {
    mocks.deleteOwnAccount.mockResolvedValue({
      hadProvider: false,
      cancelledProviderBookings: 0,
      cancelledCustomerBookings: 1,
      anonymizedCustomerBookings: 1,
      storageCleanupWarning: false,
    });
    const form = new FormData();
    form.set("confirmation", "EXCLUIR MINHA CONTA");
    await expect(deleteAccountAction({}, form)).rejects.toThrow(
      "NEXT_REDIRECT:/login?conta=encerrada",
    );
    expect(mocks.deleteOwnAccount).toHaveBeenCalledWith("user-lgpd");
    expect(mocks.signOut).toHaveBeenCalled();
  });
});
