import type { Metadata } from "next";
import Link from "next/link";
import styles from "./social.module.css";
import { SocialNav } from "./_components/social-nav";

export const metadata: Metadata = {
  title: "Marcou Social — descubra profissionais pelo trabalho",
  description:
    "Veja trabalhos reais, novidades e serviços de profissionais perto de você e agende pelo Marcou.",
  robots: { index: false, follow: false },
};

export default function SocialLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.shell}>
      <a className={styles.skipLink} href="#social-content">
        Pular para o conteúdo
      </a>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <Link href="/social" className={styles.brand} aria-label="Marcou Social, início">
            Marcou <span className={styles.brandTag}>Social</span>
          </Link>
          <SocialNav />
        </div>
      </header>
      <div id="social-content" tabIndex={-1}>
        {children}
      </div>
    </div>
  );
}
