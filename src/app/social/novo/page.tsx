import type { Metadata } from "next";
import Link from "next/link";
import styles from "../social.module.css";
import { DemoBanner } from "../_components/demo-banner";
import { Composer, type ComposerServiceOption } from "./composer";
import { shareOrigin } from "@/lib/social/share-url";
import { getSocialFeed } from "@/server/social";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Criar publicação — Marcou Social",
  robots: { index: false, follow: false },
};

export default async function NewSocialPostPage() {
  const [feed, origin] = await Promise.all([getSocialFeed({ limit: 24 }), shareOrigin()]);

  if (feed.status === "unavailable") {
    return (
      <main className={styles.page}>
        <section className={styles.emptyState}>
          <span className={styles.eyebrow}>EM PREPARAÇÃO</span>
          <h1 className={styles.emptyTitle}>Publicar ainda não está disponível</h1>
          <p className={styles.emptyLead}>
            A criação de publicações depende do schema social e da política de moderação, que
            ainda serão aprovados. Enquanto isso, você pode organizar seus serviços e sua
            agenda no painel.
          </p>
          <div className={styles.publishBar}>
            <Link className={styles.primaryButton} href="/painel">
              Ir para o painel
            </Link>
            <Link className={styles.ghostButton} href="/">
              Voltar ao início
            </Link>
          </div>
        </section>
      </main>
    );
  }

  // Serviços disponíveis para vínculo. Na demonstração, vêm do próprio conteúdo
  // fictício; com o backend real, serão os serviços ativos do profissional logado.
  const services = new Map<string, ComposerServiceOption>();
  for (const post of feed.posts) {
    const service = post.service;
    if (service?.name && !services.has(service.name)) {
      services.set(service.name, {
        id: service.id ?? service.name,
        name: service.name,
        durationMinutes: service.durationMinutes ?? null,
        priceCents: service.priceCents ?? null,
      });
    }
  }

  const authorName = "Seu perfil profissional";

  return (
    <main className={styles.page}>
      <Link className={styles.backLink} href="/social">
        ← Voltar para as publicações
      </Link>

      <header className={styles.hero}>
        <div>
          <span className={styles.eyebrow}>PUBLICAR NO MARCOU</span>
          <h1 className={styles.heroTitle}>
            Mostre o trabalho. <em>Sem parecer anúncio.</em>
          </h1>
          <p className={styles.heroLead}>
            Escolha o tipo, escreva com suas palavras e veja exatamente como vai aparecer no
            feed antes de publicar.
          </p>
        </div>
        <div className={styles.heroAside}>
          <span className={styles.heroStat}>Sem telefone ou dado de cliente</span>
          <span className={styles.heroStat}>Imagem com descrição para leitor de tela</span>
          <span className={styles.heroStat}>Perfil: {new URL(origin).host}</span>
        </div>
      </header>

      <DemoBanner notice={feed.demo.fixtureNotice} mode={feed.demo.mode === "local" ? "local" : "deploy-preview"} />

      <Composer services={[...services.values()]} authorName={authorName} />
    </main>
  );
}
