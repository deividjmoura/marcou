"use client";

import { useState } from "react";
import styles from "../social.module.css";
import { compactCount } from "@/lib/social/format";
import {
  browserShareDependencies,
  shareFeedback,
  shareOrCopy,
  type ShareOutcome,
} from "@/lib/social/share";

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 20s-7.5-4.6-7.5-9.4A4.1 4.1 0 0 1 12 7.6a4.1 4.1 0 0 1 7.5 3c0 4.8-7.5 9.4-7.5 9.4Z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 15V4m0 0 3.6 3.6M12 4 8.4 7.6M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Curtida efêmera. Não existe tabela de engajamento (#93) e nada é enviado ao
 * servidor: o estado vive só nesta aba e a interface diz isso ao leitor.
 */
export function LikeButton({ baseLikes }: { baseLikes: number }) {
  const [liked, setLiked] = useState(false);
  const count = baseLikes + (liked ? 1 : 0);

  return (
    <button
      type="button"
      className={styles.action}
      aria-pressed={liked}
      onClick={() => setLiked((value) => !value)}
      title="Curtida local de demonstração: não é salva"
    >
      <HeartIcon filled={liked} />
      <span>{compactCount(count)}</span>
      <span className={styles.srOnly}>
        {liked ? "descurtir" : "curtir"} (demonstração, não é salvo)
      </span>
    </button>
  );
}

export function ShareButton({
  title,
  text,
  url,
  label = "Compartilhar",
}: {
  title: string;
  text?: string;
  url: string;
  label?: string;
}) {
  const [outcome, setOutcome] = useState<ShareOutcome | null>(null);

  async function handleShare() {
    const result = await shareOrCopy({ title, text, url }, browserShareDependencies());
    setOutcome(result);
  }

  const tone =
    outcome == null
      ? null
      : outcome.status === "failed"
        ? styles.feedbackError
        : styles.feedback;

  return (
    <>
      <button type="button" className={styles.action} onClick={handleShare}>
        <ShareIcon />
        {label}
      </button>
      <span className={tone ?? undefined} role="status" aria-live="polite">
        {outcome ? shareFeedback(outcome) : ""}
      </span>
    </>
  );
}
