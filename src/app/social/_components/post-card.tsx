import Link from "next/link";
import styles from "../social.module.css";
import { formatDuration, formatPrice, relativeTime } from "@/lib/social/format";
import type { SocialPost } from "@/lib/social/types";
import { AuthorHead, KindBadge, socialBookServiceHref, socialPostHref, socialProfileHref } from "./atoms";
import { LikeSaveBar } from "./engagement-actions";
import { LikeButton, ShareButton } from "./interactions";
import { PostVisual } from "./media";

interface PostCardProps {
  post: SocialPost;
  now: Date;
  /** `true` no feed; no detalhe a legenda aparece inteira. */
  clampCaption?: boolean;
  priority?: boolean;
  shareUrl: string;
  /** Estado do espectador real (backend + auth); ausente → curtida de demo. */
  engagement?: {
    liked: boolean;
    saved: boolean;
  };
}

export function SocialPostCard({
  post,
  now,
  clampCaption = true,
  priority = false,
  shareUrl,
  engagement,
}: PostCardProps) {
  const service = post.service;
  const price = formatPrice(service?.priceCents);
  const duration = formatDuration(service?.durationMinutes);
  const serviceMeta = [duration, price].filter(Boolean).join(" · ");
  const bookHref = service ? socialBookServiceHref(service) : null;
  const href = socialPostHref(post.id);

  return (
    <article className={styles.postCard} aria-label={`Publicação de ${post.author.displayName}`}>
      <div className={styles.postHead}>
        <AuthorHead
          author={post.author}
          createdAtLabel={relativeTime(post.createdAt, now)}
          profileHref={socialProfileHref(post.author.slug)}
        />
        <KindBadge kind={post.kind} />
      </div>

      <Link href={href} aria-label={`Abrir publicação de ${post.author.displayName}`} tabIndex={-1}>
        <PostVisual post={post} priority={priority} />
      </Link>

      <div className={styles.postBody}>
        <p className={`${styles.caption} ${clampCaption ? styles.captionClamp : ""}`}>
          {post.caption}
        </p>

        {post.productName ? (
          <div className={styles.serviceStrip}>
            <div className={styles.serviceCopy}>
              <span className={styles.serviceLabel}>Produto</span>
              <span className={styles.serviceName}>{post.productName}</span>
            </div>
          </div>
        ) : null}

        {service ? (
          <div className={styles.serviceStrip}>
            <div className={styles.serviceCopy}>
              <span className={styles.serviceLabel}>Serviço relacionado</span>
              <span className={styles.serviceName}>{service.name}</span>
              {serviceMeta ? <span className={styles.serviceMeta}>{serviceMeta}</span> : null}
            </div>
            {bookHref ? (
              <Link className={`${styles.action} ${styles.actionPrimary}`} href={bookHref}>
                Agendar
              </Link>
            ) : null}
          </div>
        ) : null}

        <div className={styles.actionsRow}>
          {engagement ? (
            <LikeSaveBar
              postId={post.id}
              initialLiked={engagement.liked}
              initialLikeCount={post.metrics.likes}
              initialSaved={engagement.saved}
            />
          ) : (
            <LikeButton baseLikes={post.metrics.likes} />
          )}
          <Link className={styles.action} href={href}>
            Abrir
          </Link>
          <ShareButton
            title={`${post.author.displayName} no Marcou`}
            text={post.caption.slice(0, 120)}
            url={shareUrl}
            label="Compartilhar"
          />
          <span className={styles.actionSpacer} />
          <Link
            className={`${styles.action} ${styles.actionQuiet}`}
            href={socialProfileHref(post.author.slug)}
          >
            Conhecer o profissional
          </Link>
        </div>
      </div>
    </article>
  );
}
