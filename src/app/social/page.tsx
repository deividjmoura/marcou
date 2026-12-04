import type { Metadata } from "next";
import Link from "next/link";
import styles from "./social.module.css";
import { CategoryRail, FeedFilters } from "./_components/filters";
import { DemoBanner } from "./_components/demo-banner";
import { SocialPostCard } from "./_components/post-card";
import { isFeedFilter, type FeedFilter } from "@/lib/social/feed";
import { shareOrigin } from "@/lib/social/share-url";
import { getViewerState } from "@/server/social-engagement";
import { getSocialFeed } from "@/server/social";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Descobrir profissionais — Marcou Social",
  robots: { index: false, follow: false },
};

interface FeedSearchParams {
  filtro?: string;
  categoria?: string;
  cursor?: string;
}

function readFilter(value: string | undefined): FeedFilter | undefined {
  return isFeedFilter(value) ? value : undefined;
}

function buildPageHref(params: { filtro: FeedFilter; categoria: string | null; cursor: string }): string {
  const search = new URLSearchParams();
  if (params.filtro !== "para_voce") search.set("filtro", params.filtro);
  if (params.categoria) search.set("categoria", params.categoria);
  search.set("cursor", params.cursor);
  return `/social?${search.toString()}`;
}

export default async function SocialFeedPage({
  searchParams,
}: {
  searchParams: Promise<FeedSearchParams>;
}) {
  const params = await searchParams;
  const category = typeof params.categoria === "string" ? params.categoria : null;
  const cursor = typeof params.cursor === "string" ? params.cursor : null;

  const result = await getSocialFeed({
    filter: readFilter(params.filtro),
    category,
    cursor,
  });

  if (result.status === "unavailable") {
    return (
      <main className={styles.page}>
        <section className={styles.emptyState}>
          <span className={styles.eyebrow}>EM PREPARAÇÃO</span>
          <h1 className={styles.emptyTitle}>A rede social do Marcou está sendo preparada</h1>
          <p className={styles.emptyLead}>
            Esta área vai reunir trabalhos, novidades e serviços de profissionais — com o
            agendamento a um toque. O schema social e a política de moderação ainda
            dependem de aprovação, por isso ela não está aberta ao público.
          </p>
          <p className={styles.emptyLead}>
            Enquanto isso, você pode conhecer os serviços de um profissional pela página de
            agendamento ou voltar para o início.
          </p>
          <div className={styles.publishBar}>
            <Link className={styles.primaryButton} href="/">
              Voltar ao início
            </Link>
            <Link className={styles.ghostButton} href="/painel">
              Ir para o painel
            </Link>
          </div>
          {result.reason === "fixture_invalid" ? (
            <p className={styles.feedbackError}>
              Falha ao carregar a demonstração ({result.demo.loadError ?? "erro desconhecido"}).
              Nenhum conteúdo fictício foi exibido.
            </p>
          ) : null}
        </section>
      </main>
    );
  }

  const now = new Date();
  const siteUrl = await shareOrigin();

  // Estado do espectador real (curtidas/salvos) — vazio em demo/anônimo.
  const viewer = await getViewerState({
    postIds: result.status === "ready" ? result.posts.map((post) => post.id) : [],
    providerIds:
      result.status === "ready"
        ? result.posts.map((post) => post.author.providerId).filter((id): id is string => Boolean(id))
        : [],
  });
  const filter: FeedFilter = result.filter;
  const activeCategory = category;
  const professionalCount = new Set(result.posts.map((post) => post.author.slug)).size;
  const isEmpty = result.posts.length === 0;

  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <div>
          <span className={styles.eyebrow}>TRABALHOS DE QUEM FAZ</span>
          <h1 className={styles.heroTitle}>
            Descubra profissionais <em>pelo trabalho</em>, não pelo anúncio.
          </h1>
          <p className={styles.heroLead}>
            Um espaço para prestadores mostrarem resultados, novidades e serviços — e para
            você encontrar quem resolve o que precisa, com agendamento integrado.
          </p>
        </div>
        <div className={styles.heroAside}>
          <span className={styles.heroStat}>
            <strong>{result.total}</strong> publicações
          </span>
          <span className={styles.heroStat}>
            <strong>{professionalCount}</strong> profissionais nesta página
          </span>
          <span className={styles.heroStat}>
            <strong>{result.categories.length}</strong> categorias
          </span>
        </div>
      </header>

      <DemoBanner notice={result.demo.fixtureNotice} mode={result.demo.mode === "local" ? "local" : "deploy-preview"} />

      <div className={styles.layout}>
        <div className={styles.feed}>
          <FeedFilters filter={filter} category={activeCategory} categories={result.categories} />

          {isEmpty ? (
            <section className={styles.emptyState} aria-live="polite">
              <h2 className={styles.emptyTitle}>Nada publicado por aqui ainda</h2>
              <p className={styles.emptyLead}>
                {activeCategory
                  ? "Esta categoria ainda não tem publicações nesta demonstração. Veja todas as categorias para continuar explorando."
                  : "Ainda não há publicações para mostrar. Assim que os profissionais publicarem, elas aparecem aqui."}
              </p>
              <Link className={styles.ghostButton} href="/social">
                Ver todas as publicações
              </Link>
            </section>
          ) : (
            result.posts.map((post, index) => (
              <SocialPostCard
                key={post.id}
                post={post}
                now={now}
                priority={index === 0}
                shareUrl={`${siteUrl}/social/post/${post.id}`}
                engagement={
                  viewer.authed
                    ? { liked: viewer.engagement.likes.includes(post.id), saved: viewer.engagement.saves.includes(post.id) }
                    : undefined
                }
              />
            ))
          )}

          {result.nextCursor && !isEmpty ? (
            <div className={styles.publishBar}>
              <Link
                className={styles.ghostButton}
                href={buildPageHref({ filtro: filter, categoria: activeCategory, cursor: result.nextCursor })}
                scroll={false}
              >
                Ver mais publicações
              </Link>
            </div>
          ) : null}
        </div>

        <aside className={styles.rail}>
          <CategoryRail categories={result.categories} activeCategory={activeCategory} />
          <section className={styles.railCard} aria-labelledby="social-how-title">
            <h2 className={styles.railTitle} id="social-how-title">
              Como funciona
            </h2>
            <p className={styles.railHint}>
              Cada publicação é de um profissional real do Marcou, ligada a um serviço do
              catálogo dele. Quando o agendamento estiver disponível, o botão aparece no
              próprio card.
            </p>
          </section>
          <section className={styles.railCard} aria-labelledby="social-publish-title">
            <h2 className={styles.railTitle} id="social-publish-title">
              Você é profissional?
            </h2>
            <p className={styles.railHint}>
              Mostre um resultado, uma novidade ou um serviço. A publicação nasce ligada ao
              seu perfil e ao seu catálogo.
            </p>
            <div className={styles.publishBar}>
              <Link className={styles.primaryButton} href="/social/novo">
                Criar publicação
              </Link>
            </div>
          </section>
        </aside>
      </div>
    </main>
  );
}
