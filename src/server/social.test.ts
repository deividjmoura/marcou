import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  demoDecision,
  getSocialAuthor,
  getSocialFeed,
  getSocialPost,
} from "@/server/social";

const ENV_KEYS = [
  "MARCOU_DEMO_FEED_ENABLED",
  "MARCOU_DEMO_FEED_LOCAL",
  "CONTEXT",
  "PULL_REQUEST",
  "NODE_ENV",
] as const;

/** `process.env.NODE_ENV` é readonly nos tipos do Node; o teste precisa mutá-lo. */
const env = process.env as Record<string, string | undefined>;

let saved: Record<string, string | undefined> = {};

function enableLocalDemo() {
  env.MARCOU_DEMO_FEED_ENABLED = "true";
  env.MARCOU_DEMO_FEED_LOCAL = "true";
  env.NODE_ENV = "development";
  delete env.CONTEXT;
  delete env.PULL_REQUEST;
}

function disableDemo() {
  delete env.MARCOU_DEMO_FEED_ENABLED;
  delete env.MARCOU_DEMO_FEED_LOCAL;
  delete env.CONTEXT;
  delete env.PULL_REQUEST;
  env.NODE_ENV = "production";
}

beforeEach(() => {
  saved = {};
  for (const key of ENV_KEYS) saved[key] = env[key];
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved[key];
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  vi.restoreAllMocks();
});

describe("server/social — gate fechado (produção)", () => {
  it("não expõe nenhuma publicação", async () => {
    disableDemo();

    expect(demoDecision().enabled).toBe(false);
    const feed = await getSocialFeed();
    expect(feed.status).toBe("unavailable");
    if (feed.status === "unavailable") expect(feed.reason).toBe("demo_disabled");

    expect((await getSocialPost("demo_post_corte_01")).status).toBe("unavailable");
    expect((await getSocialAuthor("rafael-barbearia")).status).toBe("unavailable");
  });
});

describe("server/social — demonstração habilitada", () => {
  beforeEach(enableLocalDemo);

  it("carrega o feed da fixture com paginação e filtro", async () => {
    const feed = await getSocialFeed({ limit: 3 });
    expect(feed.status).toBe("ready");
    if (feed.status !== "ready") return;

    expect(feed.posts).toHaveLength(3);
    expect(feed.total).toBeGreaterThanOrEqual(8);
    expect(feed.nextCursor).toBe(feed.posts[2].id);
    expect(feed.categories.length).toBeGreaterThanOrEqual(5);
    expect(feed.demo.mode).toBe("local");
    expect(feed.demo.fixtureNotice).toContain("demonstrativo");
  });

  it("respeita filtro de categoria e devolve vazio quando não há publicação", async () => {
    const nails = await getSocialFeed({ category: "nail-design" });
    expect(nails.status).toBe("ready");
    if (nails.status === "ready") {
      expect(nails.posts.every((post) => post.author.category.slug === "nail-design")).toBe(true);
    }

    const unknown = await getSocialFeed({ category: "nao-existe" });
    expect(unknown.status).toBe("ready");
    if (unknown.status === "ready") expect(unknown.posts).toHaveLength(0);
  });

  it("abre uma publicação pelo id e devolve not_found para id inexistente", async () => {
    const result = await getSocialPost("demo_post_corte_01");
    expect(result.status).toBe("ready");
    if (result.status === "ready") {
      expect(result.post.author.slug).toBe("rafael-barbearia");
      expect(result.post.media[0].alt.length).toBeGreaterThan(10);
      expect(result.post.service?.name).toBe("Corte + barba");
    }

    expect((await getSocialPost("demo_post_inexistente")).status).toBe("not_found");
    expect((await getSocialPost("../../etc/passwd")).status).toBe("not_found");
  });

  it("monta o perfil do profissional com trabalhos e serviços", async () => {
    const result = await getSocialAuthor("oficina-tiago");
    expect(result.status).toBe("ready");
    if (result.status === "ready") {
      expect(result.author.category.label).toBe("Automotivo");
      expect(result.posts).toHaveLength(1);
      expect(result.posts[0].beforeAfter?.before.url).toContain("/social/demo-media/");
    }

    expect((await getSocialAuthor("nao-existe")).status).toBe("not_found");
  });

  it("não inclui telefone, e-mail ou dado pessoal nas publicações", async () => {
    const feed = await getSocialFeed({ limit: 24 });
    expect(feed.status).toBe("ready");
    if (feed.status !== "ready") return;

    const text = JSON.stringify(feed.posts);
    expect(text).not.toMatch(/@[\w-]+\.\w+/);
    expect(text).not.toMatch(/\+?\d{2}\s?\(?\d{2}\)?\s?\d{4,5}-?\d{4}/);
  });

  it("não aceita fixture inválida como feed vazio silencioso", async () => {
    // Simula erro de leitura no diretório de fixtures.
    vi.resetModules();
    const originalCwd = process.cwd;
    vi.spyOn(process, "cwd").mockReturnValue("/tmp/marcou-cwd-inexistente");

    const { getSocialFeed: reloaded } = await import("@/server/social");
    const feed = await reloaded();
    expect(feed.status).toBe("unavailable");
    if (feed.status === "unavailable") expect(feed.reason).toBe("fixture_invalid");

    vi.spyOn(process, "cwd").mockImplementation(originalCwd);
  });
});
