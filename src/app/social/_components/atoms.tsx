import Link from "next/link";
import styles from "../social.module.css";
import { socialKindMeta } from "@/lib/social/kinds";
import { initials } from "@/lib/social/format";
import type { SocialAuthor, SocialPostKind, SocialServiceLink } from "@/lib/social/types";

export function AuthorAvatar({
  name,
  src,
  large = false,
}: {
  name: string;
  src?: string | null;
  large?: boolean;
}) {
  const cls = large ? styles.avatarLg : styles.avatar;
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- Storage público ou demo local
      <img
        className={cls}
        src={src}
        alt={`Foto de ${name}`}
        loading="lazy"
        decoding="async"
      />
    );
  }
  return (
    <span className={cls} aria-hidden="true">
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
      <AuthorAvatar name={author.displayName} src={author.avatarUrl} />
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

/** Rota de agendamento do serviço vinculado, pré-selecionando `?service=<id>` quando houver. */
export function socialBookServiceHref(service: SocialServiceLink): string | null {
  if (!service.bookableProviderSlug) return null;
  const base = `/p/${service.bookableProviderSlug}`;
  return service.id ? `${base}?service=${encodeURIComponent(service.id)}` : base;
}
