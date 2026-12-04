"use client";

/**
 * Gestão das próprias publicações no modo real (Issue #91): lista com status
 * e transições do titular (draft/published/archived) via RPC — moderação
 * (#105) tem status próprios e nunca passa por aqui.
 */
import { useState, useTransition } from "react";
import styles from "../social.module.css";
import { setPostStatusAction } from "../actions";
import { socialKindMeta } from "@/lib/social/kinds";
import type { SocialPostKind } from "@/lib/social/types";

export interface MyPostItem {
  id: string;
  kind: string;
  caption: string;
  status: string;
  likeCount: number;
  commentCount: number;
}

const STATUS_LABEL: Record<string, string> = {
  draft: "Rascunho",
  published: "Publicada",
  archived: "Arquivada",
  pending: "Em moderação",
  rejected: "Rejeitada",
};

export function MyPostsPanel({ posts }: { posts: MyPostItem[] }) {
  const [items, setItems] = useState(posts);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function transition(post: MyPostItem, status: string, label: string) {
    const previous = items;
    setItems((current) =>
      current.map((item) => (item.id === post.id ? { ...item, status } : item)),
    );
    startTransition(async () => {
      const result = await setPostStatusAction(post.id, status);
      if (result.ok) {
        setFeedback(`Publicação marcada como ${STATUS_LABEL[status] ?? status}.`);
        return;
      }
      setItems(previous);
      setFeedback(result.message ?? `Não foi possível ${label.toLowerCase()}.`);
    });
  }

  if (items.length === 0) {
    return (
      <section className={styles.railCard} aria-label="Suas publicações">
        <h2 className={styles.railTitle}>Suas publicações</h2>
        <p className={styles.commentEmpty}>
          Nenhuma publicação ainda — a primeira aparece aqui assim que você criar.
        </p>
        <p role="status" aria-live="polite" className={styles.actionFeedback}>
          {feedback ?? ""}
        </p>
      </section>
    );
  }

  return (
    <section className={styles.railCard} aria-label="Suas publicações">
      <h2 className={styles.railTitle}>Suas publicações</h2>
      <ul className={styles.myPostsList}>
        {items.map((post) => {
          const meta = socialKindMeta(post.kind as SocialPostKind);
          return (
            <li key={post.id} className={styles.myPostItem}>
              <div className={styles.myPostCopy}>
                <span className={styles.kindBadge}>
                  <span aria-hidden="true">{meta.glyph}</span> {meta.shortLabel}
                </span>
                <span className={styles.myPostStatus} data-status={post.status}>
                  {STATUS_LABEL[post.status] ?? post.status}
                </span>
                <p className={styles.myPostCaption}>{post.caption}</p>
              </div>
              <div className={styles.myPostActions}>
                {post.status !== "published" && post.status !== "pending" ? (
                  <button type="button" disabled={pending} onClick={() => transition(post, "published", "Publicar")}>
                    Publicar
                  </button>
                ) : null}
                {post.status === "published" ? (
                  <button type="button" disabled={pending} onClick={() => transition(post, "draft", "Voltar a rascunho")}>
                    Voltar a rascunho
                  </button>
                ) : null}
                {post.status !== "archived" && post.status !== "pending" ? (
                  <button type="button" disabled={pending} onClick={() => transition(post, "archived", "Arquivar")}>
                    Arquivar
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      <p role="status" aria-live="polite" className={styles.actionFeedback}>
        {feedback ?? ""}
      </p>
    </section>
  );
}
