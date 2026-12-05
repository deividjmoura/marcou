import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPostMediaDraft } from "@/server/social";
import { DraftMediaEditor } from "../../draft-media-editor";
import styles from "../../../social.module.css";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata: Metadata = {
  title: "Imagens do rascunho — Marcou",
  robots: { index: false, follow: false },
};

export default async function PostDraftMediaPage({
  params,
}: {
  params: Promise<{ postId: string }>;
}) {
  const { postId } = await params;
  const state = await getPostMediaDraft(postId);
  if (state === "not_found") notFound();

  return (
    <main className={styles.page}>
      <Link className={styles.backLink} href="/social/novo">
        ← Voltar para suas publicações
      </Link>
      {state === "ready" ? (
        <DraftMediaEditor postId={postId} />
      ) : (
        <section className={styles.emptyState}>
          <h1 className={styles.emptyTitle}>
            {state === "sign_in"
              ? "Entre para editar seu rascunho"
              : "Envio de imagens indisponível"}
          </h1>
          <p className={styles.emptyLead}>
            O envio exige um rascunho seu e a criação real habilitada. Nenhuma imagem foi
            enviada.
          </p>
          {state === "sign_in" ? (
            <Link className={styles.primaryButton} href="/login">
              Entrar na minha conta
            </Link>
          ) : (
            <Link className={styles.primaryButton} href={`/social/novo/midia/${postId}`}>
              Tentar novamente
            </Link>
          )}
        </section>
      )}
    </main>
  );
}
