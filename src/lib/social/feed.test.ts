import { describe, expect, it } from "vitest";
import {
  buildFeed,
  filterPosts,
  interleaveByCategory,
  isFeedFilter,
  isSocialSlug,
  listFeedCategories,
  orderForFilter,
  paginate,
  uniqueAuthors,
} from "@/lib/social/feed";
import type { SocialPost } from "@/lib/social/types";

function post(overrides: Partial<SocialPost> & { id: string }): SocialPost {
  const { id, ...rest } = overrides;
  return {
    id,
    kind: "result",
    author: {
      slug: "ana",
      displayName: "Ana",
      category: { slug: "barbearia", label: "Barbearia" },
    },
    caption: "Legenda suficientemente longa para passar na validação.",
    createdAt: "2026-11-29T10:00:00.000Z",
    media: [],
    metrics: { likes: 1, comments: 0 },
    ...rest,
  };
}

describe("feed — filtros e ordenação", () => {
  it("reconhece filtros e slugs válidos sem aceitar entrada arbitrária", () => {
    expect(isFeedFilter("para_voce")).toBe(true);
    expect(isFeedFilter("recentes")).toBe(true);
    expect(isFeedFilter("seguindo")).toBe(false);
    expect(isFeedFilter(undefined)).toBe(false);

    expect(isSocialSlug("nail-design")).toBe(true);
    expect(isSocialSlug("../etc")).toBe(false);
    expect(isSocialSlug("Ação")).toBe(false);
    expect(isSocialSlug("")).toBe(false);
  });

  it("filtra por categoria e autor ignorando valores inválidos", () => {
    const posts = [
      post({ id: "a", author: { slug: "ana", displayName: "Ana", category: { slug: "barbearia", label: "Barbearia" } } }),
      post({ id: "b", author: { slug: "bia", displayName: "Bia", category: { slug: "unhas", label: "Unhas" } } }),
    ];

    expect(filterPosts(posts, { category: "unhas" }).map((p) => p.id)).toEqual(["b"]);
    expect(filterPosts(posts, { author: "ana" }).map((p) => p.id)).toEqual(["a"]);
    expect(filterPosts(posts, { category: "../x" })).toHaveLength(2);
  });

  it("ordena recentes por data decrescente", () => {
    const posts = [
      post({ id: "velho", createdAt: "2026-11-20T10:00:00.000Z" }),
      post({ id: "novo", createdAt: "2026-11-29T10:00:00.000Z" }),
    ];
    expect(orderForFilter(posts, "recentes").map((p) => p.id)).toEqual(["novo", "velho"]);
  });

  it("alterna categorias em 'para você' e mantém o destaque no topo", () => {
    const posts = [
      post({ id: "a1", author: { slug: "a", displayName: "A", category: { slug: "barbearia", label: "Barbearia" } }, createdAt: "2026-11-29T09:00:00.000Z" }),
      post({ id: "a2", author: { slug: "a", displayName: "A", category: { slug: "barbearia", label: "Barbearia" } }, createdAt: "2026-11-29T08:00:00.000Z" }),
      post({ id: "b1", author: { slug: "b", displayName: "B", category: { slug: "unhas", label: "Unhas" } }, createdAt: "2026-11-29T07:00:00.000Z" }),
      post({ id: "destaque", featured: true, createdAt: "2026-11-20T07:00:00.000Z" }),
    ];

    const interleaved = interleaveByCategory(posts.filter((p) => !p.featured)).map((p) => p.id);
    expect(interleaved).toEqual(["a1", "b1", "a2"]);

    const ordered = orderForFilter(posts, "para_voce").map((p) => p.id);
    expect(ordered[0]).toBe("destaque");
    expect(ordered).toHaveLength(4);
  });

  it("pagina por cursor de forma estável e não quebra com cursor inexistente", () => {
    const posts = Array.from({ length: 7 }, (_, index) => post({ id: `p${index}` }));

    const first = paginate(posts, { limit: 3 });
    expect(first.posts.map((p) => p.id)).toEqual(["p0", "p1", "p2"]);
    expect(first.nextCursor).toBe("p2");
    expect(first.total).toBe(7);

    const second = paginate(posts, { limit: 3, cursor: first.nextCursor });
    expect(second.posts.map((p) => p.id)).toEqual(["p3", "p4", "p5"]);

    const last = paginate(posts, { limit: 3, cursor: "p5" });
    expect(last.posts.map((p) => p.id)).toEqual(["p6"]);
    expect(last.nextCursor).toBeNull();

    const broken = paginate(posts, { limit: 2, cursor: "sumiu" });
    expect(broken.posts.map((p) => p.id)).toEqual(["p0", "p1"]);
  });

  it("limita o tamanho da página mesmo com parâmetro absurdo", () => {
    const posts = Array.from({ length: 40 }, (_, index) => post({ id: `p${index}` }));
    expect(paginate(posts, { limit: 999 }).posts).toHaveLength(24);
    expect(paginate(posts, { limit: 0 }).posts).toHaveLength(1);
  });

  it("constrói o feed completo com filtro padrão", () => {
    const posts = [
      post({ id: "a", author: { slug: "ana", displayName: "Ana", category: { slug: "barbearia", label: "Barbearia" } } }),
      post({ id: "b", author: { slug: "bia", displayName: "Bia", category: { slug: "unhas", label: "Unhas" } } }),
    ];
    const feed = buildFeed(posts, {});
    expect(feed.filter).toBe("para_voce");
    expect(feed.total).toBe(2);
    expect(buildFeed(posts, { filter: "seguindo" as never }).filter).toBe("para_voce");
  });

  it("lista categorias com contagem e autores únicos", () => {
    const posts = [
      post({ id: "a1", author: { slug: "ana", displayName: "Ana", category: { slug: "barbearia", label: "Barbearia" } } }),
      post({ id: "a2", author: { slug: "ana", displayName: "Ana", category: { slug: "barbearia", label: "Barbearia" } } }),
      post({ id: "b1", author: { slug: "bia", displayName: "Bia", category: { slug: "unhas", label: "Unhas" } } }),
    ];

    expect(listFeedCategories(posts)).toEqual([
      { slug: "barbearia", label: "Barbearia", count: 2 },
      { slug: "unhas", label: "Unhas", count: 1 },
    ]);
    expect(uniqueAuthors(posts).map((author) => author.slug)).toEqual(["ana", "bia"]);
  });
});
