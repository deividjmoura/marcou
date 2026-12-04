import type { Metadata } from "next";
import Link from "next/link";
import styles from "../social.module.css";
import { DemoBanner } from "../_components/demo-banner";
import { Composer, type ComposerServiceOption } from "./composer";
import { MyPostsPanel } from "./my-posts";
import { shareOrigin } from "@/lib/social/share-url";
import { getMySocialPosts, getMySocialProvider } from "@/server/social-engagement";
import { getSocialFeed } from "@/server/social";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Criar publicação — Marcou Social",
  robots: { index: false, follow: false },
};

export default async function NewSocialPostPage() {
  const [feed, origin] = await Promise.all([getSocialFeed({ limit: 24 }), shareOrigin()]);

  // Modo real: backend habilitado + conta autenticada com perfil profissional.
  // A criação vale para os tipos sem mídia; o demo permanece para o resto.
  const provider = await getMySocialProvider();
  const realMode = provider !== null;
  const myPosts = realMode ? ((await getMySocialPosts()) ?? []) : [];

  if (feed.status === "unavailable" && !realMode) {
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

  // Serviços disponíveis para vínculo. No modo real, os serviços ativos do
  // próprio profissional (RPC get_my_social_provider); na demo, o conteúdo
  // fictício da própria feed.
  let services: ComposerServiceOption[] = [];
  if (realMode && provider) {
    services = provider.services.map((service) => ({
      id: service.id,
      name: service.name,
      durationMinutes: service.durationMinutes,
      priceCents: service.priceCents,
    }));
  } else if (feed.status === "ready") {
    const unique = new Map<string, ComposerServiceOption>();
    for (const post of feed.posts) {
      const service = post.service;
      if (service?.name && !unique.has(service.name)) {
        unique.set(service.name, {
          id: service.id ?? service.name,
          name: service.name,
          durationMinutes: service.durationMinutes ?? null,
          priceCents: service.priceCents ?? null,
        });
      }
    }
    services = [...unique.values()];
  }

  const authorName = provider?.displayName ?? "Seu perfil profissional";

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

      {realMode ? null : (
        <DemoBanner
          notice={feed.demo.fixtureNotice}
          mode={feed.demo.mode === "local" ? "local" : "deploy-preview"}
        />
      )}

      <Composer
        services={services}
        authorName={authorName}
        realMode={realMode}
        profileSlug={provider?.slug ?? null}
      />

      {realMode ? <MyPostsPanel posts={myPosts} /> : null}
    </main>
  );
}
