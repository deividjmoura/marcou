"use client";

import Link from "next/link";
import styles from "./social.module.css";

export default function SocialError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className={styles.page}>
      <section className={styles.emptyState} role="alert">
        <span className={styles.eyebrow}>ALGO NÃO CARREGOU</span>
        <h1 className={styles.emptyTitle}>Não conseguimos abrir as publicações agora</h1>
        <p className={styles.emptyLead}>
          Isso pode ser temporário. Tente de novo; se continuar, volte ao início e acesse o
          profissional pela página de agendamento.
        </p>
        <div className={styles.publishBar}>
          <button type="button" className={styles.primaryButton} onClick={reset}>
            Tentar novamente
          </button>
          <Link className={styles.ghostButton} href="/">
            Ir para o início
          </Link>
        </div>
      </section>
    </main>
  );
}
