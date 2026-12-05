import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import styles from "../../social.module.css";
import { AuthorAvatar, KindBadge, socialBookServiceHref, socialProfileHref } from "../../_components/atoms";
import { DemoBanner } from "../../_components/demo-banner";
import { CommentSection, LikeSaveBar, SafetyMenu } from "../../_components/engagement-actions";
import { LikeButton, ShareButton } from "../../_components/interactions";
import { PostVisual } from "../../_components/media";
import { formatDuration, formatPrice, longDateTime } from "@/lib/social/format";
import { socialKindMeta } from "@/lib/social/kinds";
import { shareOrigin } from "@/lib/social/share-url";
import { getPublicComments, getViewerState } from "@/server/social-engagement";
import { getSocialPost } from "@/server/social";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const result = await getSocialPost(id);
  if (result.status !== "ready") {
    return { title: "Publicação — Marcou Social", robots: { index: false, follow: false } };
  }
  const description = result.post.caption.slice(0, 150);
  return {
    title: `${result.post.author.displayName} · Marcou Social`,
    description,
    robots: { index: false, follow: false },
    openGraph: {
      title: `${result.post.author.displayName} · Marcou Social`,
      description,
      type: "article",
      locale: "pt_BR",
    },
  };
}

export default async function SocialPostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await getSocialPost(id);

  if (result.status === "unavailable") {
    return (
      <main className={styles.page}>
        <section className={styles.emptyState}>
          <span className={styles.eyebrow}>EM PREPARAÇÃO</span>
          <h1 className={styles.emptyTitle}>A rede social do Marcou está sendo preparada</h1>
          <p className={styles.emptyLead}>
            As publicações ainda não estão abertas ao público. Volte ao início para conhecer
            o Marcou.
          </p>
          <Link className={styles.primaryButton} href="/">
            Voltar ao início
          </Link>
        </section>
      </main>
    );
  }

  if (result.status === "not_found") notFound();

  const post = result.post;
  const service = post.service;
  // Estado do espectador e comentários — null/vazio em modo demo ou anônimo.
  const viewer = await getViewerState({
    postIds: [post.id],
    providerIds: [post.author.providerId].filter((id): id is string => Boolean(id)),
  });
  const comments = await getPublicComments(post.id);
  const price = formatPrice(service?.priceCents);
  const duration = formatDuration(service?.durationMinutes);
  const meta = [duration, price].filter(Boolean).join(" · ");
  const shareUrl = `${await shareOrigin()}/social/post/${post.id}`;
  const kind = socialKindMeta(post.kind);

  return (
    <main className={styles.page}>
      <Link className={styles.backLink} href="/social">
        ← Voltar para as publicações
      </Link>

      <div className={styles.detail}>
        <div className={styles.detailMedia}>
          <PostVisual post={post} priority />
          {post.media.length > 0 ? (
            <div className={styles.postBody}>
              <p className={styles.hint}>
                {post.beforeAfter
                  ? "Comparação antes e depois enviada pelo profissional."
                  : "Imagem enviada pelo profissional."}{" "}
                Conteúdo demonstrativo.
              </p>
            </div>
          ) : null}
        </div>

        <div className={styles.detailBody}>
          <div className={styles.postHead} style={{ padding: 0 }}>
            <AuthorAvatar name={post.author.displayName} src={post.author.avatarUrl} />
            <div className={styles.postHeadCopy}>
              <Link className={styles.authorLink} href={socialProfileHref(post.author.slug)}>
                {post.author.displayName}
              </Link>
              <p className={styles.authorMeta}>
                {post.author.category.label}
                {post.author.city ? ` · ${post.author.city}` : ""}
              </p>
            </div>
            <KindBadge kind={post.kind} />
          </div>

          <p className={styles.detailCaption}>{post.caption}</p>

          <p className={styles.detailMeta}>
            <span>{longDateTime(post.createdAt)}</span>
            <span>{kind.label}</span>
          </p>

          {post.productName ? (
            <div className={styles.serviceStrip}>
              <div className={styles.serviceCopy}>
                <span className={styles.serviceLabel}>Produto</span>
                <span className={styles.serviceName}>{post.productName}</span>
              </div>
            </div>
          ) : null}

          {service ? (
            <div className={styles.serviceStrip}>
              <div className={styles.serviceCopy}>
                <span className={styles.serviceLabel}>Serviço relacionado</span>
                <span className={styles.serviceName}>{service.name}</span>
                {meta ? <span className={styles.serviceMeta}>{meta}</span> : null}
              </div>
              {(() => {
                const bookHref = socialBookServiceHref(service);
                return bookHref ? (
                  <Link className={`${styles.action} ${styles.actionPrimary}`} href={bookHref}>
                    Agendar
                  </Link>
                ) : (
                  <span className={styles.serviceMeta}>Agendamento disponível em breve</span>
                );
              })()}
            </div>
          ) : null}

          <div className={styles.actionsRow}>
            {viewer.authed ? (
              <LikeSaveBar
                postId={post.id}
                initialLiked={viewer.engagement.likes.includes(post.id)}
                initialLikeCount={post.metrics.likes}
                initialSaved={viewer.engagement.saves.includes(post.id)}
              />
            ) : (
              <LikeButton baseLikes={post.metrics.likes} />
            )}
            <ShareButton
              title={`${post.author.displayName} no Marcou`}
              text={post.caption.slice(0, 120)}
              url={shareUrl}
            />
          </div>

          <Link className={`${styles.action} ${styles.actionPrimary}`} href={socialProfileHref(post.author.slug)}>
            Conhecer o profissional
          </Link>

          {viewer.authed && post.author.providerId ? (
            <SafetyMenu
              providerId={post.author.providerId}
              reportTargetKind="post"
              reportTargetId={post.id}
            />
          ) : null}


          {comments ? (
            <CommentSection
              postId={post.id}
              initialItems={comments.items.map((item) => ({
                id: item.id,
                body: item.body,
                authorName: item.authorName,
                mine: item.mine,
              }))}
              initialHasMore={comments.hasMore}
              initialCount={post.metrics.comments}
            />
          ) : null}

          <DemoBanner notice={result.demo.fixtureNotice} mode={result.demo.mode === "local" ? "local" : "deploy-preview"} />
        </div>
      </div>
    </main>
  );
}
