import Link from "next/link";
import styles from "./social.module.css";

export default function SocialNotFound() {
  return (
    <main className={styles.page}>
      <section className={styles.emptyState}>
        <span className={styles.eyebrow}>PUBLICAÇÃO INDISPONÍVEL</span>
        <h1 className={styles.emptyTitle}>Essa publicação não está disponível</h1>
        <p className={styles.emptyLead}>
          Ela pode ter sido removida pelo profissional ou o link está incorreto. Você pode
          continuar explorando outros trabalhos.
        </p>
        <Link className={styles.primaryButton} href="/social">
          Ver publicações
        </Link>
      </section>
    </main>
  );
}
