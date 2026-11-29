import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  buildFeed,
  listFeedCategories,
  type FeedFilter,
  type FeedQuery,
} from "@/lib/social/feed";
import {
  evaluateDemoFeed,
  readDemoFeedEnvironment,
  type DemoFeedDecision,
} from "@/lib/social/demo-gate";
import type {
  SocialAuthor,
  SocialFeedCategory,
  SocialFeedPage,
  SocialPost,
} from "@/lib/social/types";

/**
 * Fonte de dados da experiência social.
 *
 * **Estado real do backend:** o schema social (#90–#95) ainda não existe no
 * banco. Não simulamos persistência: quando a demonstração está desligada, a
 * interface responde `unavailable` e explica que a área está em preparação.
 *
 * **Demonstração:** conteúdo fictício em `fixtures/social-demo/feed.json`,
 * lido do disco em tempo de execução (nunca importado estaticamente, para não
 * entrar no bundle do cliente). O gate é o de `docs/ADR-DEMO-FEED-LOCKS.md`
 * (fail-closed) com uma extensão explícita só para desenvolvimento local.
 *
 * **Próximo passo (documentado em `docs/SOCIAL-EXPERIENCIA.md`):** quando as
 * tabelas existirem, esta camada passa a projetar as mesmas formas a partir
 * delas; as páginas e componentes não mudam.
 */

const FIXTURE_PATH = path.join(process.cwd(), "fixtures", "social-demo", "feed.json");
const FIXTURE_VERSION = 1;

const mediaSchema = z.object({
  url: z.string().startsWith("/").max(300),
  alt: z.string().min(6).max(160),
  aspect: z.enum(["portrait", "square", "landscape"]),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});

const authorSchema = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
  displayName: z.string().min(2).max(80),
  category: z.object({
    slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
    label: z.string().min(2).max(60),
  }),
  headline: z.string().max(140).nullish(),
  city: z.string().max(80).nullish(),
  avatarUrl: z.string().startsWith("/").max(300).nullish(),
  providerSlug: z.string().max(80).nullish(),
});

const serviceSchema = z.object({
  id: z.string().max(80).nullish(),
  name: z.string().min(2).max(80),
  durationMinutes: z.number().int().positive().max(1440).nullish(),
  priceCents: z.number().int().nonnegative().nullish(),
  bookableProviderSlug: z.string().max(80).nullish(),
});

const postSchema = z.object({
  id: z.string().regex(/^(demo_)?[a-z0-9_-]{3,64}$/),
  kind: z.enum([
    "result",
    "before_after",
    "service",
    "product",
    "portfolio",
    "news",
    "tip",
  ]),
  authorSlug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
  caption: z.string().min(12).max(600),
  createdAt: z.string().datetime(),
  media: z.array(mediaSchema).max(4).default([]),
  beforeAfter: z
    .object({ before: mediaSchema, after: mediaSchema })
    .nullish(),
  service: serviceSchema.nullish(),
  productName: z.string().max(80).nullish(),
  metrics: z
    .object({
      likes: z.number().int().nonnegative(),
      comments: z.number().int().nonnegative(),
    })
    .default({ likes: 0, comments: 0 }),
  featured: z.boolean().default(false),
});

const fixtureSchema = z.object({
  version: z.literal(FIXTURE_VERSION),
  notice: z.string().max(300),
  authors: z.array(authorSchema).min(1),
  posts: z.array(postSchema).min(1),
});

type Fixture = z.infer<typeof fixtureSchema>;
type FixturePost = z.infer<typeof postSchema>;

export interface DemoState extends DemoFeedDecision {
  /** Nome do arquivo de fixture carregado (para o selo de demonstração). */
  fixtureNotice?: string;
  /** Erro de leitura/validação — nunca escondido atrás de um feed vazio. */
  loadError?: string;
}

export function demoDecision(): DemoFeedDecision {
  return evaluateDemoFeed(readDemoFeedEnvironment());
}

function toPost(post: FixturePost, authors: Map<string, z.infer<typeof authorSchema>>): SocialPost {
  const author = authors.get(post.authorSlug);
  if (!author) throw new Error(`autor ausente na fixture: ${post.authorSlug}`);

  const socialAuthor: SocialAuthor = {
    slug: author.slug,
    displayName: author.displayName,
    category: author.category,
    headline: author.headline ?? null,
    city: author.city ?? null,
    avatarUrl: author.avatarUrl ?? null,
    providerSlug: author.providerSlug ?? null,
  };

  return {
    id: post.id,
    kind: post.kind,
    author: socialAuthor,
    caption: post.caption,
    createdAt: post.createdAt,
    media: post.media.map((item) => ({
      url: item.url,
      alt: item.alt,
      aspect: item.aspect,
      width: item.width,
      height: item.height,
    })),
    beforeAfter: post.beforeAfter
      ? {
          before: { ...post.beforeAfter.before },
          after: { ...post.beforeAfter.after },
        }
      : null,
    service: post.service
      ? {
          id: post.service.id ?? null,
          name: post.service.name,
          durationMinutes: post.service.durationMinutes ?? null,
          priceCents: post.service.priceCents ?? null,
          bookableProviderSlug: post.service.bookableProviderSlug ?? null,
        }
      : null,
    productName: post.productName ?? null,
    metrics: post.metrics,
    featured: post.featured,
  };
}

async function readFixture(): Promise<{ fixture: Fixture; posts: SocialPost[] }> {
  const raw = await readFile(FIXTURE_PATH, "utf8");
  const parsed = fixtureSchema.parse(JSON.parse(raw));
  const authors = new Map(parsed.authors.map((author) => [author.slug, author]));
  const posts = parsed.posts
    .map((post) => toPost(post, authors))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return { fixture: parsed, posts };
}

export type SocialFeedResult =
  | {
      status: "ready";
      posts: SocialPost[];
      categories: SocialFeedCategory[];
      total: number;
      nextCursor: string | null;
      filter: FeedFilter;
      demo: DemoState;
    }
  | {
      status: "unavailable";
      reason: "demo_disabled" | "fixture_invalid";
      demo: DemoState;
    };

export async function getSocialFeed(query: FeedQuery = {}): Promise<SocialFeedResult> {
  const decision = demoDecision();

  if (!decision.enabled) {
    return {
      status: "unavailable",
      reason: "demo_disabled",
      demo: { ...decision },
    };
  }

  try {
    const { fixture, posts } = await readFixture();
    const page: SocialFeedPage & { filter: FeedFilter } = buildFeed(posts, query);
    return {
      status: "ready",
      posts: page.posts,
      categories: listFeedCategories(posts),
      total: page.total,
      nextCursor: page.nextCursor,
      filter: page.filter,
      demo: { ...decision, fixtureNotice: fixture.notice },
    };
  } catch (error) {
    return {
      status: "unavailable",
      reason: "fixture_invalid",
      demo: {
        ...decision,
        loadError: error instanceof Error ? error.name : "unknown",
      },
    };
  }
}

export type SocialPostResult =
  | { status: "ready"; post: SocialPost; demo: DemoState }
  | { status: "not_found"; demo: DemoState }
  | { status: "unavailable"; reason: "demo_disabled"; demo: DemoState };

export async function getSocialPost(id: string): Promise<SocialPostResult> {
  const decision = demoDecision();
  if (!decision.enabled) {
    return { status: "unavailable", reason: "demo_disabled", demo: { ...decision } };
  }

  try {
    const { posts } = await readFixture();
    const post = posts.find((entry) => entry.id === id);
    return post
      ? { status: "ready", post, demo: { ...decision } }
      : { status: "not_found", demo: { ...decision } };
  } catch {
    return { status: "unavailable", reason: "demo_disabled", demo: { ...decision } };
  }
}

export type SocialAuthorResult =
  | {
      status: "ready";
      author: SocialAuthor;
      posts: SocialPost[];
      categories: SocialFeedCategory[];
      demo: DemoState;
    }
  | { status: "not_found"; demo: DemoState }
  | { status: "unavailable"; reason: "demo_disabled"; demo: DemoState };

export async function getSocialAuthor(slug: string): Promise<SocialAuthorResult> {
  const decision = demoDecision();
  if (!decision.enabled) {
    return { status: "unavailable", reason: "demo_disabled", demo: { ...decision } };
  }

  try {
    const { posts } = await readFixture();
    const authorPosts = posts.filter((post) => post.author.slug === slug);
    if (authorPosts.length === 0) {
      return { status: "not_found", demo: { ...decision } };
    }
    return {
      status: "ready",
      author: authorPosts[0].author,
      posts: authorPosts,
      categories: listFeedCategories(authorPosts),
      demo: { ...decision },
    };
  } catch {
    return { status: "unavailable", reason: "demo_disabled", demo: { ...decision } };
  }
}

/** Caminho absoluto da mídia demo — usado pela rota que serve as imagens. */
export function demoMediaPath(fileName: string): string {
  return path.join(process.cwd(), "fixtures", "social-demo", "media", fileName);
}
