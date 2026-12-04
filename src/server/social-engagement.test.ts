import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

vi.mock("server-only", () => ({}));

const backendEnabled = vi.hoisted(() => ({ value: false }));
const getUserResult = vi.hoisted(() => ({ value: { data: { user: null as { id: string } | null } } }));

vi.mock("@/server/social", () => ({
  backendDecision: () => ({ enabled: backendEnabled.value, reason: backendEnabled.value ? "flag_on" : "flag_ausente" }),
}));

vi.mock("@/lib/env", () => ({
  isSupabaseConfigured: () => true,
}));

// Supabase chain stub: from(...).select(...).eq(...).in(...) → rows por tabela.
const rowsByTable = vi.hoisted(() => ({ value: {} as Record<string, Array<Record<string, unknown>>> }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => getUserResult.value },
    from(table: string) {
      const rows = rowsByTable.value[table] ?? [];
      const chain = () => ({
        select: () => chain(),
        eq: () => chain(),
        in: () => Promise.resolve({ data: rows, error: null }),
      });
      return chain();
    },
    rpc: async () => ({ data: null, error: null }),
  }),
}));

import { getPublicComments, getViewerState } from "./social-engagement";

beforeEach(() => {
  rowsByTable.value = {};
  getUserResult.value = { data: { user: null } };
  backendEnabled.value = false;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("getViewerState", () => {
  it("com a flag desligada, devolve estado vazio sem tocar no banco", async () => {
    const state = await getViewerState({ postIds: ["p1"], providerIds: ["prov1"] });
    expect(state.authed).toBe(false);
    expect(state.engagement).toEqual({ likes: [], saves: [], following: [] });
  });

  it("sem conta autenticada, devolve estado vazio", async () => {
    backendEnabled.value = true;
    const state = await getViewerState({ postIds: ["p1"], providerIds: ["prov1"] });
    expect(state.authed).toBe(false);
    expect(state.engagement.likes).toEqual([]);
  });

  it("autenticado, mapeia curtidas, salvos e follows das tabelas sob RLS", async () => {
    backendEnabled.value = true;
    getUserResult.value = { data: { user: { id: "u-1" } } };
    rowsByTable.value = {
      social_reactions: [{ post_id: "p1" }],
      social_saves: [{ post_id: "p2" }],
      social_follows: [{ provider_id: "prov-7" }],
    };
    const state = await getViewerState({ postIds: ["p1", "p2"], providerIds: ["prov-7"] });
    expect(state.authed).toBe(true);
    expect(state.engagement).toEqual({
      likes: ["p1"],
      saves: ["p2"],
      following: ["prov-7"],
    });
  });
});

describe("getPublicComments", () => {
  it("com a flag desligada devolve null (UI fica em modo demo)", async () => {
    expect(await getPublicComments("p1")).toBeNull();
  });
});
