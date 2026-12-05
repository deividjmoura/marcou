import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import styles from "../../social.module.css";
import { AuthorAvatar, socialBookServiceHref, socialPostHref } from "../../_components/atoms";
import { DemoBanner } from "../../_components/demo-banner";
import { FollowButton, SafetyMenu } from "../../_components/engagement-actions";
import { ShareButton } from "../../_components/interactions";
import { formatDuration, formatPrice, relativeTime } from "@/lib/social/format";
import { socialKindMeta } from "@/lib/social/kinds";
import type { SocialPost, SocialServiceLink } from "@/lib/social/types";
import { shareOrigin } from "@/lib/social/share-url";
import { getViewerState } from "@/server/social-engagement";
import { getSocialAuthor } from "@/server/social";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const result = await getSocialAuthor(slug);
  if (result.status !== "ready") {
    return { title: "Profissional — Marcou Social", robots: { index: false, follow: false } };
  }
  return {
    title: `${result.author.displayName} — Marcou Social`,
    description:
      result.author.headline ??
      `Trabalhos e serviços de ${result.author.displayName} no Marcou.`,
    robots: { index: false, follow: false },
  };
}

function collectServices(posts: SocialPost[]): SocialServiceLink[] {
  const map = new Map<string, SocialServiceLink>();
  for (const post of posts) {
    if (post.service && !map.has(post.service.name)) map.set(post.service.name, post.service);
  }
  return [...map.values()];
}

function PortfolioCard({ post, now }: { post: SocialPost; now: Date }) {
  const first = post.beforeAfter?.after ?? post.media[0] ?? null;
  const label = socialKindMeta(post.kind).shortLabel;

  return (
    <Link className={styles.portfolioItem} href={socialPostHref(post.id)} aria-label={`${label}: abrir publicação`}>
      {first ? (
        // eslint-disable-next-line @next/next/no-img-element -- imagem da demonstração servida por rota própria
        <img src={first.url} alt={first.alt} loading="lazy" decoding="async" />
      ) : (
        <span className={styles.portfolioText}>
          <strong>{label}</strong>
          <p>{post.caption}</p>
        </span>
      )}
      {first ? (
        <span className={styles.postBody} style={{ display: "block", padding: "10px 12px" }}>
          <span className={styles.serviceLabel}>{label}</span>
          <span className={styles.serviceMeta}>{relativeTime(post.createdAt, now)}</span>
        </span>
      ) : null}
    </Link>
  );
}

export default async function SocialAuthorPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const result = await getSocialAuthor(slug);

  if (result.status === "unavailable") {
    return (
      <main className={styles.page}>
        <section className={styles.emptyState}>
          <span className={styles.eyebrow}>EM PREPARAÇÃO</span>
          <h1 className={styles.emptyTitle}>A rede social do Marcou está sendo preparada</h1>
          <p className={styles.emptyLead}>
            Os perfis sociais ainda não estão abertos ao público. Volte ao início para
            conhecer o Marcou.
          </p>
          <Link className={styles.primaryButton} href="/">
            Voltar ao início
          </Link>
        </section>
      </main>
    );
  }

  if (result.status === "not_found") notFound();

  const { author, posts } = result;
  const now = new Date();
  const services = collectServices(posts);
  const shareUrl = `${await shareOrigin()}/social/p/${author.slug}`;
  const categories = [...new Set(posts.map((post) => socialKindMeta(post.kind).shortLabel))];

  // Follow real e menu de segurança quando há backend + conta autenticada.
  const viewerState = author.providerId
    ? await getViewerState({ providerIds: [author.providerId] })
    : null;
  const followState =
    author.providerId && viewerState?.authed
      ? viewerState.engagement.following.includes(author.providerId)
      : null;

  return (
    <main className={styles.page}>
      <Link className={styles.backLink} href="/social">
        ← Voltar para as publicações
      </Link>

      <section className={styles.profileHero} aria-labelledby="social-profile-name">
        <div className={styles.cover} aria-hidden="true" />
        <div className={styles.profileBody}>
          <div className={styles.profileTop}>
            <AuthorAvatar name={author.displayName} src={author.avatarUrl} large />
            <ShareButton
              title={`${author.displayName} no Marcou`}
              text={author.headline ?? undefined}
              url={shareUrl}
              label="Compartilhar perfil"
            />
            {author.providerId && followState !== null ? (
              <FollowButton
                providerId={author.providerId}
                initialFollowing={followState}
                initialFollowerCount={0}
              />
            ) : null}
          </div>

          <div>
            <h1 className={styles.profileName} id="social-profile-name">
              {author.displayName}
            </h1>
            {author.headline ? <p className={styles.profileHeadline}>{author.headline}</p> : null}
            <div className={styles.profileFacts}>
              <span className={styles.fact}>{author.category.label}</span>
              {author.city ? <span className={styles.fact}>{author.city}</span> : null}
              <span className={styles.fact}>
                {posts.length} {posts.length === 1 ? "publicação" : "publicações"}
              </span>
              {services.length > 0 ? (
                <span className={styles.fact}>
                  {services.length} {services.length === 1 ? "serviço" : "serviços"}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      {author.providerId && viewerState?.authed ? (
        <SafetyMenu
          providerId={author.providerId}
          reportTargetKind="profile"
          reportTargetId={author.providerId}
        />
      ) : null}

      <DemoBanner notice={result.demo.fixtureNotice} mode="deploy-preview" />

      <section aria-labelledby="social-portfolio-title">
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle} id="social-portfolio-title">
            Trabalhos
          </h2>
          <p className={styles.sectionHint}>{categories.join(" · ")}</p>
        </div>
        <div className={styles.portfolioGrid}>
          {posts.map((post) => (
            <PortfolioCard key={post.id} post={post} now={now} />
          ))}
        </div>
      </section>

      {services.length > 0 ? (
        <section aria-labelledby="social-services-title">
          <div className={styles.sectionHead}>
            <h2 className={styles.sectionTitle} id="social-services-title">
              Serviços
            </h2>
            <p className={styles.sectionHint}>Ligados às publicações deste perfil</p>
          </div>
          <div className={styles.serviceRows}>
            {services.map((service) => {
              const price = formatPrice(service.priceCents);
              const duration = formatDuration(service.durationMinutes);
              const meta = [duration, price].filter(Boolean).join(" · ");
              const bookHref = socialBookServiceHref(service);
              return (
                <div className={styles.serviceRow} key={service.id ?? service.name}>
                  <div className={styles.serviceRowCopy}>
                    <p className={styles.serviceRowName}>{service.name}</p>
                    {meta ? <p className={styles.serviceMeta}>{meta}</p> : null}
                  </div>
                  {bookHref ? (
                    <Link className={`${styles.action} ${styles.actionPrimary}`} href={bookHref}>
                      Agendar
                    </Link>
                  ) : (
                    <span className={styles.serviceMeta}>Agendamento em breve</span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      <section className={styles.railCard} style={{ marginTop: 28 }} aria-labelledby="social-profile-note">
        <h2 className={styles.railTitle} id="social-profile-note">
          Sobre este perfil
        </h2>
        <p className={styles.railHint}>
          Este profissional ainda não tem página de agendamento publicada nesta demonstração.
          Quando a rede social entrar no ar, o botão de agendamento abre a agenda real em
          <code> /p/{author.slug}</code> e a publicação passa a respeitar moderação e
          privacidade.
        </p>
        <div className={styles.publishBar}>
          <Link className={styles.ghostButton} href="/social">
            Ver outras publicações
          </Link>
        </div>
      </section>
    </main>
  );
}
