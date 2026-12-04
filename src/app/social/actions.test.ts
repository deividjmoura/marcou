import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

const backendEnabled = vi.hoisted(() => ({ value: true }));
const authUser = vi.hoisted(() => ({ value: { id: "u-1" } as { id: string } | null }));
const rpc = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/env", () => ({ isSupabaseConfigured: () => true }));

vi.mock("@/server/social", () => ({
  backendDecision: () => ({ enabled: backendEnabled.value, reason: backendEnabled.value ? "flag_on" : "flag_ausente" }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: authUser.value } }) },
    rpc,
  }),
}));

import {
  createPostAction,
  reportAction,
  setMuteAction,
  setPostStatusAction,
  submitCommentAction,
  toggleBlockAction,
  toggleFollowAction,
  toggleLikeAction,
  toggleSaveAction,
} from "./actions";

beforeEach(() => {
  rpc.mockReset();
  backendEnabled.value = true;
  authUser.value = { id: "u-1" };
});

const UUID = "0d1a8900-0000-4000-8000-000000000001";

describe("guardrails comuns", () => {
  it("com a flag desligada, nenhuma ação chega ao banco", async () => {
    backendEnabled.value = false;
    const result = await toggleLikeAction(UUID);
    expect(result.ok).toBe(false);
    expect(result.message).toContain("não está ativada");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sem conta autenticada, pede login sem chamar RPC", async () => {
    authUser.value = null;
    const result = await toggleSaveAction(UUID);
    expect(result.ok).toBe(false);
    expect(result.message).toContain("Entre na sua conta");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejeita identificadores que não são uuid", async () => {
    const result = await toggleLikeAction("post-de-demo");
    expect(result.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("mapeamento das RPCs", () => {
  it("curtida devolve o estado da RPC para reconciliação", async () => {
    rpc.mockResolvedValue({ data: { active: true, likeCount: 9 }, error: null });
    const result = await toggleLikeAction(UUID);
    expect(rpc).toHaveBeenCalledWith("toggle_social_reaction", { p_post_id: UUID, p_kind: "like" });
    expect(result.ok).toBe(true);
    expect(result.state).toEqual({ active: true, likeCount: 9 });
  });

  it("salvar devolve { saved }", async () => {
    rpc.mockResolvedValue({ data: { saved: true }, error: null });
    const result = await toggleSaveAction(UUID);
    expect(rpc).toHaveBeenCalledWith("toggle_social_save", { p_post_id: UUID });
    expect(result.state).toEqual({ saved: true });
  });

  it("follow devolve { following, followerCount }", async () => {
    rpc.mockResolvedValue({ data: { following: true, followerCount: 3 }, error: null });
    const result = await toggleFollowAction(UUID);
    expect(rpc).toHaveBeenCalledWith("toggle_social_follow", { p_provider_id: UUID });
    expect(result.state).toEqual({ following: true, followerCount: 3 });
  });

  it("comentário valida 1..600 e descarta espaços", async () => {
    rpc.mockResolvedValue({ data: { commentId: "c-9", commentCount: 4 }, error: null });
    const result = await submitCommentAction(UUID, "  ótimo trabalho  ");
    expect(rpc).toHaveBeenCalledWith("add_social_comment", { p_post_id: UUID, p_body: "ótimo trabalho" });
    expect(result.ok).toBe(true);

    const empty = await submitCommentAction(UUID, "   ");
    expect(empty.ok).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);

    const long = await submitCommentAction(UUID, "x".repeat(601));
    expect(long.ok).toBe(false);
    expect(long.message).toContain("600");
  });

  it("comentário inválido no banco vira mensagem conhecida", async () => {
    rpc.mockRejectedValue(new Error("publicação não disponível para comentários"));
    const result = await submitCommentAction(UUID, "qualquer texto útil");
    expect(result.ok).toBe(false);
    expect(result.message).toContain("não disponível");
  });

  it("block/mute usam as RPCs por provider (nunca uuid de conta)", async () => {
    rpc.mockResolvedValue({ data: { blocked: true }, error: null });
    await toggleBlockAction(UUID);
    expect(rpc).toHaveBeenCalledWith("toggle_social_block_for_provider", { p_provider_id: UUID });

    rpc.mockResolvedValue({ data: { muted: true }, error: null });
    await setMuteAction(UUID, true);
    expect(rpc).toHaveBeenCalledWith("set_social_mute_for_provider", {
      p_provider_id: UUID,
      p_muted: true,
    });
  });

  it("denúncia valida catálogo de motivo e tipo do alvo", async () => {
    rpc.mockResolvedValue({ data: { reportId: "r-1", status: "open" }, error: null });
    const result = await reportAction("post", UUID, "spam", "  conteúdo repetido  ");
    expect(rpc).toHaveBeenCalledWith("create_social_report", {
      p_target_kind: "post",
      p_target_id: UUID,
      p_reason: "spam",
      p_description: "conteúdo repetido",
    });
    expect(result.ok).toBe(true);

    const invalidReason = await reportAction("post", UUID, "odio", null);
    expect(invalidReason.ok).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);

    const invalidKind = await reportAction("booking" as "post", UUID, "spam", null);
    expect(invalidKind.ok).toBe(false);

    const longDescription = await reportAction("post", UUID, "spam", "x".repeat(1001));
    expect(longDescription.ok).toBe(false);
    expect(longDescription.message).toContain("1000");
  });

  it("criação real valida tipo sem mídia, tamanho e uuid do serviço", async () => {
    rpc.mockResolvedValue({ data: { postId: "post-1", status: "published" }, error: null });
    const ok = await createPostAction("tip", "Dica real publicada pelo profissional", null, "cabelo");
    expect(rpc).toHaveBeenCalledWith("create_social_post", {
      p_kind: "tip",
      p_caption: "Dica real publicada pelo profissional",
      p_service_id: null,
      p_category_slug: "cabelo",
    });
    expect(ok.ok).toBe(true);
    expect(ok.state).toEqual({ postId: "post-1", status: "published" });

    const mediaKind = await createPostAction("result", "Resultado exige imagem no pipeline", null, null);
    expect(mediaKind.ok).toBe(false);
    expect(mediaKind.message).toContain("sem mídia");

    const short = await createPostAction("tip", "curta!", null, null);
    expect(short.ok).toBe(false);

    const invalidService = await createPostAction("service", "Divulgação com serviço inválido", "svc-nao-uuid", null);
    expect(invalidService.ok).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("gestão de status só aceita estados do titular", async () => {
    rpc.mockResolvedValue({ data: { postId: "post-1", status: "draft" }, error: null });
    const ok = await setPostStatusAction("0d1a8900-0000-4000-8000-000000000009", "draft");
    expect(rpc).toHaveBeenCalledWith("set_social_post_status", {
      p_post_id: "0d1a8900-0000-4000-8000-000000000009",
      p_status: "draft",
    });
    expect(ok.ok).toBe(true);

    const moderation = await setPostStatusAction("0d1a8900-0000-4000-8000-000000000009", "pending");
    expect(moderation.ok).toBe(false);
    expect(moderation.message).toContain("não disponível para o titular");

    const rejected = await setPostStatusAction("0d1a8900-0000-4000-8000-000000000009", "rejected");
    expect(rejected.ok).toBe(false);
  });

  it("erro de criação mapeado para mensagem conhecida", async () => {
    rpc.mockRejectedValue(new Error("tipo não disponível sem mídia (em breve com o pipeline de imagens)"));
    const result = await createPostAction("result", "Resultado exige imagem no pipeline", null, null);
    expect(result.ok).toBe(false);
    expect(result.message).toContain("sem mídia");
  });

  it("erro desconhecido do banco vira fallback genérico", async () => {
    rpc.mockRejectedValue(new Error("conexão recusada"));
    const result = await toggleFollowAction(UUID);
    expect(result.ok).toBe(false);
    expect(result.message).toContain("Não foi possível seguir");
  });
});
