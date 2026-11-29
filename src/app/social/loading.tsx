import styles from "./social.module.css";
import { PostCardSkeleton } from "./_components/skeletons";

export default function SocialLoading() {
  return (
    <main className={styles.page} aria-busy="true">
      <header className={styles.hero}>
        <div>
          <span className={styles.eyebrow}>TRABALHOS DE QUEM FAZ</span>
          <div className={styles.skeletonLine} style={{ width: "min(520px, 86%)", height: 34, marginTop: 14 }} />
          <div className={styles.skeletonLine} style={{ width: "min(420px, 70%)", height: 14, marginTop: 14 }} />
        </div>
      </header>
      <div className={styles.layout}>
        <div className={styles.feed}>
          <span className={styles.hint}>Carregando publicações…</span>
          <PostCardSkeleton />
          <PostCardSkeleton />
        </div>
        <aside className={styles.rail} aria-hidden="true">
          <div className={styles.skeletonCard} style={{ height: 220 }} />
          <div className={styles.skeletonCard} style={{ height: 150 }} />
        </aside>
      </div>
    </main>
  );
}
