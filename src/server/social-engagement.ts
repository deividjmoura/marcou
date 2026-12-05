/**
 * Estado do espectador autenticado do Marcou Social (Issue #93).
 *
 * Server-only: lê social_reactions/social_saves/social_follows sob RLS da
 * própria conta para pintar o estado inicial dos botões. A flag
 * `MARCOU_SOCIAL_BACKEND_ENABLED` é obrigatória (fail-closed, mesmo gate do
 * feed); sem auth ou sem flag, o UI permanece no modo demonstração.
 */
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { backendDecision } from "@/server/social";

export interface ViewerEngagement {
  /** Ids de post curtidos pelo espectador. */
  likes: string[];
  /** Ids de post salvos pelo espectador. */
  saves: string[];
  /** Ids de provider que o espectador segue. */
  following: string[];
}

export interface ViewerState {
  /** Conta autenticada; null → UI em modo demonstração/anônimo. */
  authed: boolean;
  engagement: ViewerEngagement;
}

const EMPTY: ViewerEngagement = { likes: [], saves: [], following: [] };

export async function getViewerState(input: {
  postIds?: string[];
  providerIds?: string[];
}): Promise<ViewerState> {
  if (!backendDecision().enabled) {
    return { authed: false, engagement: EMPTY };
  }

  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    const user = data?.user;
    if (!user?.id) {
      return { authed: false, engagement: EMPTY };
    }

    const postIds = (input.postIds ?? []).filter((id) => id.length > 0);
    const providerIds = [...new Set(input.providerIds ?? [])].filter((id) => id.length > 0);

    const likes: string[] = [];
    if (postIds.length > 0) {
      const { data: reactions } = await supabase
        .from("social_reactions")
        .select("post_id")
        .eq("user_id", user.id)
        .in("post_id", postIds);
      for (const row of reactions ?? []) {
        if (typeof row.post_id === "string") likes.push(row.post_id);
      }
    }

    const saves: string[] = [];
    if (postIds.length > 0) {
      const { data: saved } = await supabase
        .from("social_saves")
        .select("post_id")
        .eq("user_id", user.id)
        .in("post_id", postIds);
      for (const row of saved ?? []) {
        if (typeof row.post_id === "string") saves.push(row.post_id);
      }
    }

    const following: string[] = [];
    if (providerIds.length > 0) {
      const { data: follows } = await supabase
        .from("social_follows")
        .select("provider_id")
        .eq("follower_id", user.id)
        .in("provider_id", providerIds);
      for (const row of follows ?? []) {
        if (typeof row.provider_id === "string") following.push(row.provider_id);
      }
    }

    return { authed: true, engagement: { likes, saves, following } };
  } catch {
    return { authed: false, engagement: EMPTY };
  }
}

export interface PublicComment {
  id: string;
  body: string;
  createdAt: string;
  authorName: string;
  mine: boolean;
}

export async function getPublicComments(
  postId: string,
  cursor?: string | null,
): Promise<{ items: PublicComment[]; hasMore: boolean } | null> {
  if (!backendDecision().enabled) {
    return null;
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("get_public_social_comments", {
      p_post_id: postId,
      p_cursor: cursor ?? null,
      p_limit: 20,
    });

    if (error || data == null) return null;
    const payload = data as { items?: unknown; hasMore?: unknown };
    if (!Array.isArray(payload.items)) return null;

    const items: PublicComment[] = [];
    for (const raw of payload.items) {
      if (!raw || typeof raw !== "object") continue;
      const entry = raw as Record<string, unknown>;
      if (
        typeof entry.id !== "string" ||
        typeof entry.body !== "string" ||
        typeof entry.createdAt !== "string" ||
        typeof entry.authorName !== "string"
      ) {
        continue;
      }
      items.push({
        id: entry.id,
        body: entry.body,
        createdAt: entry.createdAt,
        authorName: entry.authorName,
        mine: entry.mine === true,
      });
    }

    return { items, hasMore: payload.hasMore === true };
  } catch {
    return null;
  }
}

export interface MySocialService {
  id: string;
  name: string;
  durationMinutes: number | null;
  priceCents: number | null;
}

export interface MySocialProvider {
  providerId: string;
  slug: string;
  displayName: string;
  isPublished: boolean;
  services: MySocialService[];
}

export async function getMySocialProvider(): Promise<MySocialProvider | null> {
  if (!backendDecision().enabled) {
    return null;
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("get_my_social_provider");
    if (error || data == null || typeof data !== "object") return null;

    const raw = data as Record<string, unknown>;
    if (typeof raw.providerId !== "string" || typeof raw.slug !== "string") return null;

    const services: MySocialService[] = Array.isArray(raw.services)
      ? raw.services
          .filter(
            (entry): entry is Record<string, unknown> =>
              Boolean(entry) && typeof entry === "object",
          )
          .filter((entry) => typeof entry.id === "string" && typeof entry.name === "string")
          .map((entry) => ({
            id: entry.id as string,
            name: entry.name as string,
            durationMinutes:
              typeof entry.durationMinutes === "number" ? entry.durationMinutes : null,
            priceCents: typeof entry.priceCents === "number" ? entry.priceCents : null,
          }))
      : [];

    return {
      providerId: raw.providerId,
      slug: raw.slug,
      displayName:
        typeof raw.displayName === "string" ? raw.displayName : "Seu perfil profissional",
      isPublished: raw.isPublished === true,
      services,
    };
  } catch {
    return null;
  }
}

export interface MySocialPost {
  id: string;
  kind: string;
  caption: string;
  status: string;
  createdAt: string;
  likeCount: number;
  commentCount: number;
  mediaCount: number;
}

export async function getMySocialPosts(limit = 20): Promise<MySocialPost[] | null> {
  if (!backendDecision().enabled) {
    return null;
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("get_my_social_posts", { p_limit: limit });
    if (error || data == null || typeof data !== "object") return null;

    const raw = data as { items?: unknown };
    if (!Array.isArray(raw.items)) return null;

    return raw.items
      .filter(
        (entry): entry is Record<string, unknown> =>
          Boolean(entry) && typeof entry === "object",
      )
      .filter(
        (entry) =>
          typeof entry.id === "string" &&
          typeof entry.kind === "string" &&
          typeof entry.caption === "string" &&
          typeof entry.status === "string" &&
          typeof entry.createdAt === "string",
      )
      .map((entry) => ({
        id: entry.id as string,
        kind: entry.kind as string,
        caption: entry.caption as string,
        status: entry.status as string,
        createdAt: entry.createdAt as string,
        likeCount: typeof entry.likeCount === "number" ? entry.likeCount : 0,
        commentCount: typeof entry.commentCount === "number" ? entry.commentCount : 0,
        mediaCount: typeof entry.mediaCount === "number" ? entry.mediaCount : 0,
      }));
  } catch {
    return null;
  }
}
