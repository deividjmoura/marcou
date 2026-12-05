import { beforeEach, describe, expect, it, vi } from "vitest";
import { RATE_LIMIT_POLICIES } from "@/lib/rate-limit";

const mocks = vi.hoisted(() => ({
  backend: vi.fn(),
  configured: vi.fn(),
  getUser: vi.fn(),
  rpc: vi.fn(),
  enforceRateLimit: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/social", () => ({ backendDecision: mocks.backend }));
vi.mock("@/lib/env", () => ({ isSupabaseConfigured: mocks.configured }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: mocks.getUser },
    rpc: mocks.rpc,
  }),
}));
vi.mock("@/server/rate-limit", () => ({
  enforceRateLimit: mocks.enforceRateLimit,
}));

import {
  createPostAction,
  removeCommentAction,
  reportAction,
  setMuteAction,
  setPostStatusAction,
  submitCommentAction,
  toggleBlockAction,
  toggleFollowAction,
  toggleLikeAction,
  toggleSaveAction,
} from "./actions";

const VALID_UUID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.backend.mockReturnValue({ enabled: true });
  mocks.configured.mockReturnValue(true);
  mocks.getUser.mockResolvedValue({ data: { user: { id: "actor-uuid" } } });
  mocks.enforceRateLimit.mockResolvedValue({
    allowed: true,
    retryAfterSeconds: 0,
    skipped: false,
  });
  mocks.rpc.mockResolvedValue({ data: { ok: true }, error: null });
});

describe("social actions — rate limiting & validation (MED-01 + ALTO-04)", () => {
  it("aplica políticas dedicadas por categoria de ação social com o id da conta", async () => {
    await toggleLikeAction(VALID_UUID);
    expect(mocks.enforceRateLimit).toHaveBeenLastCalledWith(
      RATE_LIMIT_POLICIES.socialToggle,
      { identifier: "actor-uuid" },
    );

    await toggleSaveAction(VALID_UUID);
    expect(mocks.enforceRateLimit).toHaveBeenLastCalledWith(
      RATE_LIMIT_POLICIES.socialToggle,
      { identifier: "actor-uuid" },
    );

    await toggleFollowAction(VALID_UUID);
    expect(mocks.enforceRateLimit).toHaveBeenLastCalledWith(
      RATE_LIMIT_POLICIES.socialToggle,
      { identifier: "actor-uuid" },
    );

    await toggleBlockAction(VALID_UUID);
    expect(mocks.enforceRateLimit).toHaveBeenLastCalledWith(
      RATE_LIMIT_POLICIES.socialToggle,
      { identifier: "actor-uuid" },
    );

    await setMuteAction(VALID_UUID, true);
    expect(mocks.enforceRateLimit).toHaveBeenLastCalledWith(
      RATE_LIMIT_POLICIES.socialToggle,
      { identifier: "actor-uuid" },
    );

    await submitCommentAction(VALID_UUID, "Excelente trabalho!");
    expect(mocks.enforceRateLimit).toHaveBeenLastCalledWith(
      RATE_LIMIT_POLICIES.socialComment,
      { identifier: "actor-uuid" },
    );

    await removeCommentAction(VALID_UUID);
    expect(mocks.enforceRateLimit).toHaveBeenLastCalledWith(
      RATE_LIMIT_POLICIES.socialComment,
      { identifier: "actor-uuid" },
    );

    await reportAction("post", VALID_UUID, "spam", "Conteúdo repetitivo");
    expect(mocks.enforceRateLimit).toHaveBeenLastCalledWith(
      RATE_LIMIT_POLICIES.socialReport,
      { identifier: "actor-uuid" },
    );

    await createPostAction("service", "Corte e hidratação com agenda aberta", VALID_UUID, "cabelo");
    expect(mocks.enforceRateLimit).toHaveBeenLastCalledWith(
      RATE_LIMIT_POLICIES.socialPost,
      { identifier: "actor-uuid" },
    );

    await setPostStatusAction(VALID_UUID, "published");
    expect(mocks.enforceRateLimit).toHaveBeenLastCalledWith(
      RATE_LIMIT_POLICIES.socialPost,
      { identifier: "actor-uuid" },
    );
  });

  it("bloqueia a mutação sem chamar RPC quando o rate limit é excedido", async () => {
    mocks.enforceRateLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 125,
      skipped: false,
    });

    const result = await submitCommentAction(VALID_UUID, "Tentativa em rajada");
    expect(result).toEqual({
      ok: false,
      message: "Muitas tentativas em pouco tempo. Tente novamente em 3 min.",
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("exige serviço vinculado quando o tipo da publicação é service (ALTO-04)", async () => {
    const missing = await createPostAction("service", "Divulgando serviço sem id", null, null);
    expect(missing).toEqual({
      ok: false,
      message: "Selecione o serviço que deseja divulgar.",
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("sanitiza falhas desconhecidas do banco sem vazar detalhes internos", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { message: 'relation "internal_secret_table" does not exist' },
    });
    const result = await setPostStatusAction(VALID_UUID, "published");
    expect(result).toEqual({
      ok: false,
      message: "Não foi possível atualizar a publicação.",
    });
  });
});
