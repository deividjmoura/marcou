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
import {
  evaluateSocialBackend,
  readSocialBackendEnvironment,
} from "@/lib/social/backend-gate";
import { isSupabaseConfigured } from "@/lib/env";
import type {
  SocialAuthor,
  SocialFeedCategory,
  SocialFeedPage,
  SocialPost,
  SocialPostKind,
  SocialMediaAspect,
} from "@/lib/social/types";

/**
 * Fonte de dados da experiência social.
 *
 * **Backend real (opcional):** quando `MARCOU_SOCIAL_BACKEND_ENABLED=true`, tenta
 * a RPC `get_public_social_feed` via Supabase (projeção mínima, sem telefone,
 * e-mail, `storage_path` ou dado de terceiro). Falhas de configuração, rede ou
 * RPC devolvem `unavailable` sem vazar exceção — fail-closed.
 *
 * **Com a flag desligada (padrão):** comportamento idêntico ao anterior —
 * demonstração gated (`docs/ADR-DEMO-FEED-LOCKS.md`) ou "em preparação".
 * A UI em `src/app/social/**` não muda de contrato.
 *
 * **Demonstração:** fixture em `fixtures/social-demo/feed.json`, lida do disco
 * em tempo de execução (nunca importada estaticamente).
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
      reason: "demo_disabled" | "fixture_invalid" | "backend_unavailable";
      demo: DemoState;
    };

const BACKEND_KINDS = new Set([
  "result",
  "before_after",
  "portfolio",
  "product",
  "news",
  "tip",
  "service",
]);

const BACKEND_ASPECTS = new Set(["portrait", "square", "landscape"]);

type BackendFeedItem = {
  id?: unknown;
  kind?: unknown;
  caption?: unknown;
  createdAt?: unknown;
  productName?: unknown;
  categorySlug?: unknown;
  authorSlug?: unknown;
  authorName?: unknown;
  authorAvatarPath?: unknown;
  serviceId?: unknown;
  serviceName?: unknown;
  serviceDurationMinutes?: unknown;
  servicePriceCents?: unknown;
  likeCount?: unknown;
  commentCount?: unknown;
  providerId?: unknown;
  media?: unknown;
};

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

/**
 * Converte `providers.avatar_path` validado em URL pública (variante otimizada
 * quando canônica), sem expor paths arbitrários fora do bucket `service-images`.
 */
function resolveSocialAvatarUrl(rawPath: unknown): string | null {
  if (typeof rawPath !== "string" || !rawPath.trim()) return null;
  const trimmed = rawPath.trim();
  if (!/^providers\/[0-9a-f-]{36}\/avatar(?:\/optimized)?\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/i.test(trimmed)) {
    return null;
  }
  const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "");
  if (!baseUrl) return null;
  const resolvedPath = trimmed.includes("/optimized/")
    ? trimmed
    : trimmed.replace(/\/([^/]+)$/, "/optimized/$1");
  return `${baseUrl}/storage/v1/object/public/service-images/${resolvedPath}`;
}

/** Projeta item da RPC pública para o contrato da UI — sem storage_path. */
function mapBackendItem(raw: BackendFeedItem): SocialPost | null {
  if (typeof raw.id !== "string" || !isUuid(raw.id)) return null;
  if (typeof raw.kind !== "string" || !BACKEND_KINDS.has(raw.kind)) return null;
  if (typeof raw.caption !== "string" || raw.caption.trim().length < 12) return null;
  if (typeof raw.createdAt !== "string") return null;
  if (typeof raw.authorSlug !== "string" || typeof raw.authorName !== "string") return null;

  const categorySlug =
    typeof raw.categorySlug === "string" && raw.categorySlug.length > 0
      ? raw.categorySlug
      : "servicos-gerais";

  const mediaRaw = Array.isArray(raw.media) ? raw.media : [];
  const media = mediaRaw
    .map((entry) => {
      if (!entry || typeof entry !== "object") return null;
      const m = entry as Record<string, unknown>;
      const aspect = typeof m.aspect === "string" && BACKEND_ASPECTS.has(m.aspect)
        ? (m.aspect as SocialMediaAspect)
        : null;
      const alt = typeof m.alt === "string" ? m.alt : null;
      if (!aspect || !alt || alt.trim().length < 6) return null;
      // URL pública ainda não assinada nesta etapa: placeholder estável sem path interno.
      return {
        url: `/social/media/${raw.id}/${typeof m.position === "number" ? m.position : 0}`,
        alt,
        aspect,
        width: typeof m.width === "number" ? m.width : undefined,
        height: typeof m.height === "number" ? m.height : undefined,
        role: typeof m.role === "string" ? m.role : "single",
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const before = media.find((m) => m.role === "before");
  const after = media.find((m) => m.role === "after");
  const singles = media.filter((m) => m.role === "single").map((item) => {
    const { role, ...rest } = item;
    void role;
    return rest;
  });

  const beforeAfter =
    before && after
      ? {
          before: { url: before.url, alt: before.alt, aspect: before.aspect, width: before.width, height: before.height },
          after: { url: after.url, alt: after.alt, aspect: after.aspect, width: after.width, height: after.height },
        }
      : null;

  return {
    id: raw.id,
    kind: raw.kind as SocialPostKind,
    author: {
      slug: raw.authorSlug,
      displayName: raw.authorName,
      category: { slug: categorySlug, label: categorySlug },
      avatarUrl: resolveSocialAvatarUrl(raw.authorAvatarPath),
      providerSlug: raw.authorSlug,
      providerId: typeof raw.providerId === "string" ? raw.providerId : null,
    },
    caption: raw.caption,
    createdAt: raw.createdAt,
    media: beforeAfter ? [] : singles,
    beforeAfter,
    service:
      typeof raw.serviceName === "string" && raw.serviceName.length >= 2
        ? {
            id: typeof raw.serviceId === "string" ? raw.serviceId : null,
            name: raw.serviceName,
            durationMinutes:
              typeof raw.serviceDurationMinutes === "number"
                ? raw.serviceDurationMinutes
                : null,
            priceCents:
              typeof raw.servicePriceCents === "number" && raw.servicePriceCents >= 0
                ? raw.servicePriceCents
                : null,
            bookableProviderSlug: raw.authorSlug,
          }
        : null,
    productName: typeof raw.productName === "string" ? raw.productName : null,
    metrics: {
      likes: typeof raw.likeCount === "number" && raw.likeCount >= 0 ? raw.likeCount : 0,
      comments: typeof raw.commentCount === "number" && raw.commentCount >= 0 ? raw.commentCount : 0,
    },
  };
}

export function backendDecision() {
  return evaluateSocialBackend(readSocialBackendEnvironment());
}

async function readBackendFeed(query: FeedQuery): Promise<SocialFeedResult> {
  const decision = demoDecision();
  const demo: DemoState = { ...decision, mode: "disabled", enabled: false, reason: "backend_path" };

  if (!isSupabaseConfigured()) {
    return { status: "unavailable", reason: "backend_unavailable", demo };
  }

  try {
    const { createClient } = await import("@/lib/supabase/server");
    const supabase = await createClient();
    const limit = Math.min(Math.max(query.limit ?? 12, 1), 24);
    const cursor =
      typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
    const category =
      typeof query.category === "string" && query.category.length > 0
        ? query.category
        : null;

    const { data, error } = await supabase.rpc("get_public_social_feed", {
      p_cursor: cursor,
      p_category: category,
      p_limit: limit,
    });

    if (error || data == null) {
      return { status: "unavailable", reason: "backend_unavailable", demo };
    }

    const payload = data as { items?: unknown; hasMore?: unknown };
    const items = Array.isArray(payload.items) ? payload.items : [];
    const posts = items
      .map((item) => mapBackendItem(item as BackendFeedItem))
      .filter((post): post is SocialPost => post !== null);

    const hasMore = payload.hasMore === true;
    const nextCursor =
      hasMore && posts.length > 0 ? posts[posts.length - 1]!.id : null;

    const filter: FeedFilter =
      query.filter === "para_voce" || query.filter === "recentes"
        ? query.filter
        : "recentes";

    return {
      status: "ready",
      posts,
      categories: listFeedCategories(posts),
      total: posts.length,
      nextCursor,
      filter,
      demo,
    };
  } catch {
    return { status: "unavailable", reason: "backend_unavailable", demo };
  }
}

export async function getSocialFeed(query: FeedQuery = {}): Promise<SocialFeedResult> {
  if (backendDecision().enabled) {
    return readBackendFeed(query);
  }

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
  | {
      status: "unavailable";
      reason: "demo_disabled" | "backend_unavailable";
      demo: DemoState;
    };

export async function getSocialPost(id: string): Promise<SocialPostResult> {
  if (backendDecision().enabled) {
    const decision = demoDecision();
    const demo: DemoState = { ...decision, mode: "disabled", enabled: false, reason: "backend_path" };

    if (!isSupabaseConfigured()) {
      return { status: "unavailable", reason: "backend_unavailable", demo };
    }

    try {
      const { createClient } = await import("@/lib/supabase/server");
      const supabase = await createClient();
      // Par bloqueado → RPC devolve null (mesma semântica de não revelar).
      const { data, error } = await supabase.rpc("get_public_social_post", {
        p_post_id: id,
      });

      if (error) {
        return { status: "unavailable", reason: "backend_unavailable", demo };
      }
      if (data == null) {
        return { status: "not_found", demo };
      }

      const post = mapBackendItem(data as BackendFeedItem);
      if (!post) {
        return { status: "not_found", demo };
      }
      return { status: "ready", post, demo };
    } catch {
      return { status: "unavailable", reason: "backend_unavailable", demo };
    }
  }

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
  | {
      status: "unavailable";
      reason: "demo_disabled" | "backend_unavailable";
      demo: DemoState;
    };

export async function getSocialAuthor(slug: string): Promise<SocialAuthorResult> {
  if (backendDecision().enabled) {
    const decision = demoDecision();
    const demo: DemoState = { ...decision, mode: "disabled", enabled: false, reason: "backend_path" };

    if (!isSupabaseConfigured()) {
      return { status: "unavailable", reason: "backend_unavailable", demo };
    }

    try {
      const { createClient } = await import("@/lib/supabase/server");
      const supabase = await createClient();
      // Provider não publicado ou par bloqueado → null (mesma semântica de
      // página vazia: não revela existência).
      const { data, error } = await supabase.rpc("get_public_social_author", {
        p_slug: slug,
      });

      if (error || data == null) {
        return { status: "not_found", demo };
      }

      const payload = data as { author?: unknown; posts?: unknown };
      if (!payload.author || typeof payload.author !== "object") {
        return { status: "not_found", demo };
      }

      const authorRaw = payload.author as Record<string, unknown>;
      if (typeof authorRaw.slug !== "string" || typeof authorRaw.displayName !== "string") {
        return { status: "not_found", demo };
      }

      const postsRaw = Array.isArray(payload.posts) ? payload.posts : [];
      const posts = postsRaw
        .map((entry) => mapBackendItem(entry as BackendFeedItem))
        .filter((entry): entry is SocialPost => entry !== null);

      const categorySlug =
        typeof authorRaw.categorySlug === "string" && authorRaw.categorySlug.length > 0
          ? authorRaw.categorySlug
          : "servicos-gerais";

      return {
        status: "ready",
        author: {
          slug: authorRaw.slug,
          displayName: authorRaw.displayName,
          category: { slug: categorySlug, label: categorySlug },
          avatarUrl: resolveSocialAvatarUrl(authorRaw.avatarPath),
          providerSlug: authorRaw.slug,
          providerId: typeof authorRaw.providerId === "string" ? authorRaw.providerId : null,
        },
        posts,
        categories: [],
        demo,
      };
    } catch {
      return { status: "unavailable", reason: "backend_unavailable", demo };
    }
  }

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

/** Public route resolver: only inspected media of published posts/providers. */
export async function getPublicPostMediaUrl(
  postId: string,
  position: number,
): Promise<string | null> {
  if (
    !backendDecision().enabled ||
    !isSupabaseConfigured() ||
    !isUuid(postId) ||
    !Number.isInteger(position) ||
    position < 0 ||
    position > 3
  ) {
    return null;
  }
  try {
    const { socialMediaAdmin } = await import("@/lib/social/media-admin");
    const admin = socialMediaAdmin();
    const { data, error } = await admin.rpc("resolve_social_post_media", {
      p_post: postId,
      p_position: position,
    });
    if (
      error ||
      typeof data !== "string" ||
      !/^providers\/[0-9a-f-]{36}\/posts\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/.test(data)
    ) {
      return null;
    }
    return admin.storage.from("service-images").getPublicUrl(data).data.publicUrl;
  } catch {
    return null;
  }
}

/** #91 creates drafts; this read gate never creates or publishes one implicitly. */
export async function getPostMediaDraft(
  postId: string,
): Promise<"ready" | "unavailable" | "sign_in" | "not_found"> {
  if (!backendDecision().enabled || !isSupabaseConfigured()) return "unavailable";
  if (!isUuid(postId)) return "not_found";
  try {
    const { createClient } = await import("@/lib/supabase/server");
    const client = await createClient();
    const {
      data: { user },
      error: authError,
    } = await client.auth.getUser();
    if (authError || !user) return "sign_in";
    const { data, error } = await client
      .from("social_posts")
      .select("id, status")
      .eq("id", postId)
      .maybeSingle();
    if (error) return "unavailable";
    return data?.status === "draft" ? "ready" : "not_found";
  } catch {
    return "unavailable";
  }
}
