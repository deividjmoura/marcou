import { PostImage } from "./post-image";
import styles from "../social.module.css";
import { SOCIAL_ASPECT_CLASS } from "@/lib/social/kinds";
import type { SocialMedia, SocialPost } from "@/lib/social/types";

/**
 * Mídia da publicação. A área é reservada pela proporção declarada nos dados
 * (4:5, 1:1 ou 16:10), então vertical e quadrada convivem sem corte ruim nem
 * salto de layout. `unoptimized` porque as imagens da demonstração são servidas
 * por uma rota própria, com gate.
 */

interface MediaProps {
  media: SocialMedia;
  priority?: boolean;
  sizes?: string;
}

export function PostMedia({ media, priority = false, sizes }: MediaProps) {
  return (
    <figure className={`${styles.mediaFrame} ${styles[SOCIAL_ASPECT_CLASS[media.aspect]]}`}>
      <PostImage
        src={media.url}
        alt={media.alt}
        sizes={sizes ?? "(min-width: 960px) 640px, 100vw"}
        priority={priority}
      />
    </figure>
  );
}

export function BeforeAfterMedia({ post }: { post: SocialPost }) {
  if (!post.beforeAfter) return null;
  const { before, after } = post.beforeAfter;

  return (
    <div className={styles.beforeAfter} role="group" aria-label="Comparação antes e depois">
      <figure className={styles.baPane}>
        <PostImage src={before.url} alt={before.alt} sizes="(min-width: 960px) 320px, 50vw" />
        <figcaption className={styles.baLabel}>Antes</figcaption>
      </figure>
      <figure className={styles.baPane}>
        <PostImage src={after.url} alt={after.alt} sizes="(min-width: 960px) 320px, 50vw" />
        <figcaption className={styles.baLabel}>Depois</figcaption>
      </figure>
    </div>
  );
}

/** Mídia principal do card/detalhe, com fallback textual quando não há imagem. */
export function PostVisual({ post, priority = false }: { post: SocialPost; priority?: boolean }) {
  if (post.beforeAfter) return <BeforeAfterMedia post={post} />;
  const first = post.media[0];
  if (first) return <PostMedia media={first} priority={priority} />;
  return null;
}
