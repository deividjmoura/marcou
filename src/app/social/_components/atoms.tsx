import Link from "next/link";
import styles from "../social.module.css";
import { socialKindMeta } from "@/lib/social/kinds";
import { initials } from "@/lib/social/format";
import type { SocialAuthor, SocialPostKind } from "@/lib/social/types";

export function AuthorAvatar({
  name,
  large = false,
}: {
  name: string;
  large?: boolean;
}) {
  return (
    <span className={large ? styles.avatarLg : styles.avatar} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export function KindBadge({ kind }: { kind: SocialPostKind }) {
  const meta = socialKindMeta(kind);
  return (
    <span className={styles.kindBadge}>
      <span aria-hidden="true">{meta.glyph}</span>
      {meta.shortLabel}
    </span>
  );
}

export function AuthorHead({
  author,
  createdAtLabel,
  profileHref,
}: {
  author: SocialAuthor;
  createdAtLabel: string;
  profileHref: string;
}) {
  return (
    <header className={styles.postHead}>
      <AuthorAvatar name={author.displayName} />
      <div className={styles.postHeadCopy}>
        <Link className={styles.authorLink} href={profileHref}>
          {author.displayName}
        </Link>
        <p className={styles.authorMeta}>
          {author.category.label}
          {author.city ? ` · ${author.city}` : ""} · {createdAtLabel}
        </p>
      </div>
    </header>
  );
}

export function DemoTag() {
  return <span className={styles.demoTag}>Demonstração</span>;
}

/** Rota canônica do perfil social do profissional. */
export function socialProfileHref(slug: string): string {
  return `/social/p/${slug}`;
}

export function socialPostHref(id: string): string {
  return `/social/post/${id}`;
}
