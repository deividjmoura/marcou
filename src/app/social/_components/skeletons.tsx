import styles from "../social.module.css";

/** Esqueleto com a mesma silhueta do card final (evita salto de layout). */
export function PostCardSkeleton() {
  return (
    <div className={styles.skeletonCard} aria-hidden="true">
      <div className={styles.postHead}>
        <div className={styles.skeletonCircle} />
        <div style={{ display: "grid", gap: 8, flex: 1 }}>
          <div className={styles.skeletonLine} style={{ width: "42%" }} />
          <div className={styles.skeletonLine} style={{ width: "28%", height: 8 }} />
        </div>
      </div>
      <div className={styles.skeletonMedia} />
      <div className={styles.skeletonBody}>
        <div className={styles.skeletonLine} style={{ width: "92%" }} />
        <div className={styles.skeletonLine} style={{ width: "84%" }} />
        <div className={styles.skeletonLine} style={{ width: "58%" }} />
      </div>
    </div>
  );
}

export function FeedSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className={styles.feed} aria-busy="true" aria-live="polite">
      <span className={styles.hint}>Carregando publicações…</span>
      {Array.from({ length: count }, (_, index) => (
        <PostCardSkeleton key={index} />
      ))}
    </div>
  );
}
