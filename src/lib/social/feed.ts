import type {
  SocialFeedCategory,
  SocialFeedPage,
  SocialPost,
} from "@/lib/social/types";

/**
 * Seleção e ordenação do feed — funções puras, sem I/O.
 *
 * Filtros implementados: **Para você**, **Recentes** e **categoria**. O filtro
 * "Seguindo" foi deliberadamente deixado de fora: não existe grafo de follows no
 * banco (#92), e um filtro que sempre volta vazio seria um botão decorativo.
 */

export const FEED_FILTERS = ["para_voce", "recentes"] as const;
export type FeedFilter = (typeof FEED_FILTERS)[number];

export const FEED_FILTER_LABELS: Record<FeedFilter, string> = {
  para_voce: "Para você",
  recentes: "Recentes",
};

export interface FeedQuery {
  filter?: FeedFilter;
  category?: string | null;
  author?: string | null;
  limit?: number;
  cursor?: string | null;
}

export const DEFAULT_FEED_PAGE_SIZE = 6;
export const MAX_FEED_PAGE_SIZE = 24;

export function isFeedFilter(value: unknown): value is FeedFilter {
  return value === "para_voce" || value === "recentes";
}

/** Aceita apenas slugs simples; qualquer outra coisa é ignorada (não é erro). */
export function isSocialSlug(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{1,63}$/.test(value);
}

function byNewest(a: SocialPost, b: SocialPost): number {
  const diff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  return diff !== 0 ? diff : a.id.localeCompare(b.id);
}

/**
 * "Para você" não é ranking de engajamento (o contrato proíbe popularidade como
 * elegibilidade): é uma edição editorial que alterna categorias para que o feed
 * não vire uma parede de um único profissional. Determinístico e testável.
 */
export function interleaveByCategory(posts: SocialPost[]): SocialPost[] {
  const queues = new Map<string, SocialPost[]>();
  for (const post of [...posts].sort(byNewest)) {
    const key = post.author.category.slug;
    const queue = queues.get(key) ?? [];
    queue.push(post);
    queues.set(key, queue);
  }

  const order = [...queues.keys()].sort((a, b) => {
    const firstA = queues.get(a)![0];
    const firstB = queues.get(b)![0];
    return byNewest(firstA, firstB);
  });

  const result: SocialPost[] = [];
  let added = true;
  while (added) {
    added = false;
    for (const key of order) {
      const queue = queues.get(key)!;
      const next = queue.shift();
      if (next) {
        result.push(next);
        added = true;
      }
    }
  }
  return result;
}

/** Destaque fixo no topo (ex.: novidade do próprio município), depois editoria. */
export function orderForFilter(posts: SocialPost[], filter: FeedFilter): SocialPost[] {
  if (filter === "recentes") return [...posts].sort(byNewest);
  const featured = posts.filter((post) => post.featured).sort(byNewest);
  const rest = posts.filter((post) => !post.featured);
  return [...featured, ...interleaveByCategory(rest)];
}

export function filterPosts(posts: SocialPost[], query: FeedQuery = {}): SocialPost[] {
  const category = isSocialSlug(query.category) ? query.category : null;
  const author = isSocialSlug(query.author) ? query.author : null;

  return posts.filter((post) => {
    if (category && post.author.category.slug !== category) return false;
    if (author && post.author.slug !== author) return false;
    return true;
  });
}

/**
 * Paginação por cursor estável: o cursor é o ID do último item entregue. Se o
 * item sumir (conteúdo removido), a página recomeça do começo em vez de quebrar.
 */
export function paginate(
  posts: SocialPost[],
  options: { limit?: number; cursor?: string | null } = {},
): SocialFeedPage {
  const requested = options.limit ?? DEFAULT_FEED_PAGE_SIZE;
  const limit = Math.min(
    Math.max(Number.isFinite(requested) ? Math.trunc(requested) : DEFAULT_FEED_PAGE_SIZE, 1),
    MAX_FEED_PAGE_SIZE,
  );

  let start = 0;
  if (options.cursor) {
    const index = posts.findIndex((post) => post.id === options.cursor);
    start = index >= 0 ? index + 1 : 0;
  }

  const slice = posts.slice(start, start + limit);
  const nextIndex = start + slice.length;
  const nextCursor = nextIndex < posts.length ? posts[nextIndex - 1]?.id ?? null : null;

  return { posts: slice, nextCursor, total: posts.length };
}

export function buildFeed(
  all: SocialPost[],
  query: FeedQuery = {},
): SocialFeedPage & { filter: FeedFilter } {
  const filter = isFeedFilter(query.filter) ? query.filter : "para_voce";
  const filtered = filterPosts(all, query);
  const ordered = orderForFilter(filtered, filter);
  return { ...paginate(ordered, query), filter };
}

export function listFeedCategories(posts: SocialPost[]): SocialFeedCategory[] {
  const map = new Map<string, SocialFeedCategory>();
  for (const post of posts) {
    const { slug, label } = post.author.category;
    const entry = map.get(slug);
    if (entry) entry.count += 1;
    else map.set(slug, { slug, label, count: 1 });
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** Um profissional pode publicar vários posts; o feed mostra o autor uma vez. */
export function uniqueAuthors(posts: SocialPost[]) {
  const seen = new Map<string, SocialPost["author"]>();
  for (const post of posts) {
    if (!seen.has(post.author.slug)) seen.set(post.author.slug, post.author);
  }
  return [...seen.values()];
}
