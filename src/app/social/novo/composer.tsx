"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import styles from "../social.module.css";
import {
  CAPTION_MAX_LENGTH,
  EMPTY_COMPOSER_DRAFT,
  MEDIA_ALT_MAX_LENGTH,
  MAX_MEDIA_ITEMS,
  isComposerDraftDirty,
  validateComposerDraft,
  type ComposerDraft,
  type ComposerMediaDraft,
} from "@/lib/social/composer";
import { formatDuration, formatPrice } from "@/lib/social/format";
import { SOCIAL_KIND_LIST, socialKindMeta } from "@/lib/social/kinds";
import type { SocialPostKind } from "@/lib/social/types";
import { createPostAction } from "../actions";

export interface ComposerServiceOption {
  id: string;
  name: string;
  durationMinutes: number | null;
  priceCents: number | null;
}

interface ComposerProps {
  services: ComposerServiceOption[];
  authorName: string;
  /** Backend real + conta autenticada: publica de verdade (tipos sem mídia). */
  realMode?: boolean;
  /** Slug do perfil para o link de confirmação no modo real. */
  profileSlug?: string | null;
}

function aspectFromSize(width: number, height: number): ComposerMediaDraft["aspect"] {
  const ratio = width / height;
  if (ratio < 0.9) return "portrait";
  if (ratio > 1.25) return "landscape";
  return "square";
}

const KIND_HINT: Partial<Record<SocialPostKind, string>> = {
  before_after: "Duas imagens, mesmo enquadramento.",
  product: "Sem preço estampado na foto.",
};

export function Composer({ services, authorName, realMode = false, profileSlug = null }: ComposerProps) {
  const [draft, setDraft] = useState<ComposerDraft>({ ...EMPTY_COMPOSER_DRAFT });
  const [touched, setTouched] = useState(false);
  const [phase, setPhase] = useState<"editing" | "publishing" | "published">("editing");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const captionId = useId();
  const altIdPrefix = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const objectUrls = useRef<string[]>([]);

  const isDirty = phase === "editing" && isComposerDraftDirty(draft);

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  function confirmLeave(): boolean {
    if (!isDirty) return true;
    return window.confirm(
      "Há alterações não publicadas neste rascunho. Se sair agora, elas serão perdidas.",
    );
  }

  useEffect(() => {
    return () => {
      for (const url of objectUrls.current) URL.revokeObjectURL(url);
      objectUrls.current = [];
    };
  }, []);

  const validation = useMemo(() => validateComposerDraft(draft), [draft]);
  const kindMeta = socialKindMeta(draft.kind);
  const selectedService = services.find((service) => service.id === draft.serviceId) ?? null;
  const showErrors = touched;

  function updateMedia(index: number, patch: Partial<ComposerMediaDraft>) {
    setDraft((current) => ({
      ...current,
      media: current.media.map((item, position) =>
        position === index ? { ...item, ...patch } : item,
      ),
    }));
  }

  function removeMedia(index: number) {
    setDraft((current) => {
      const target = current.media[index];
      if (target?.url?.startsWith("blob:")) URL.revokeObjectURL(target.url);
      return { ...current, media: current.media.filter((_, position) => position !== index) };
    });
  }

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const remaining = MAX_MEDIA_ITEMS - draft.media.length;
    const accepted = Array.from(files)
      .filter((file) => file.type.startsWith("image/"))
      .slice(0, Math.max(remaining, 0));

    const next: ComposerMediaDraft[] = [];
    for (const file of accepted) {
      const url = URL.createObjectURL(file);
      objectUrls.current.push(url);
      const aspect = await new Promise<ComposerMediaDraft["aspect"]>((resolve) => {
        const probe = new window.Image();
        probe.onload = () => resolve(aspectFromSize(probe.naturalWidth, probe.naturalHeight));
        probe.onerror = () => resolve("square");
        probe.src = url;
      });
      next.push({ url, alt: "", aspect });
    }

    setDraft((current) => ({ ...current, media: [...current.media, ...next].slice(0, MAX_MEDIA_ITEMS) }));
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function resetDraft() {
    for (const item of draft.media) {
      if (item.url?.startsWith("blob:")) URL.revokeObjectURL(item.url);
    }
    objectUrls.current = [];
    setDraft({ ...EMPTY_COMPOSER_DRAFT });
    setTouched(false);
    setPhase("editing");
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (!validation.valid) {
      const firstError = document.querySelector<HTMLElement>("[data-composer-error='true']");
      firstError?.focus();
      return;
    }

    setPhase("publishing");
    setSubmitError(null);

    if (!realMode) {
      // Demonstração: nada é enviado ao servidor — a interface informa isso
      // de forma explícita em vez de simular "publicado".
      window.setTimeout(() => setPhase("published"), 450);
      return;
    }

    // Modo real: cria a publicação (tipos sem mídia) via server action
    // fail-closed; o estado devolvido pela RPC decide a confirmação.
    const result = await createPostAction(
      draft.kind,
      draft.caption,
      draft.serviceId ?? null,
      null,
    );
    if (result.ok) {
      setPhase("published");
      return;
    }
    setPhase("editing");
    setSubmitError(result.message ?? "Não foi possível publicar.");
  }

  if (phase === "published") {
    return (
      <section className={styles.formCard} aria-live="polite">
        <div className={styles.successCard}>
          {realMode ? (
            <>
              <strong>Publicação criada</strong>
              <span>
                Publicada no seu perfil social. Tipos com imagem entram quando o pipeline de
                upload for liberado; a moderação (#105) acompanha o conteúdo publicado.
              </span>
            </>
          ) : (
            <>
              <strong>Prévia da publicação concluída</strong>
              <span>
                A interface está pronta, mas <b>nada foi enviado ao servidor</b>: o schema social
                (posts, mídia e moderação) ainda depende de aprovação. Quando ele existir, este
                mesmo botão publica de verdade.
              </span>
            </>
          )}
        </div>
        <div className={styles.publishBar}>
          <button type="button" className={styles.primaryButton} onClick={resetDraft}>
            Criar outra publicação
          </button>
          <Link className={styles.ghostButton} href="/social">
            Voltar para o feed
          </Link>
          {realMode && profileSlug ? (
            <Link className={styles.ghostButton} href={`/social/p/${profileSlug}`}>
              Ver no seu perfil
            </Link>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <div className={styles.composeGrid}>
      <form className={styles.formCard} onSubmit={handleSubmit} noValidate>
        <fieldset className={styles.field} style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className={styles.label}>Tipo de publicação</legend>
          <div className={styles.kindGrid}>
            {SOCIAL_KIND_LIST.map((meta) => {
              const active = draft.kind === meta.kind;
              return (
                <button
                  key={meta.kind}
                  type="button"
                  className={`${styles.kindOption} ${active ? styles.kindOptionActive : ""}`}
                  aria-pressed={active}
                  disabled={realMode && meta.requiresMedia}
                  title={realMode && meta.requiresMedia ? "Precisa de imagem — em breve" : undefined}
                  onClick={() => setDraft((current) => ({ ...current, kind: meta.kind }))}
                >
                  <span className={styles.kindOptionTitle}>
                    <span aria-hidden="true">{meta.glyph}</span> {meta.shortLabel}
                  </span>
                  <span className={styles.kindOptionHint}>
                    {KIND_HINT[meta.kind] ?? meta.description}
                  </span>
                </button>
              );
            })}
          </div>
          <p className={styles.hint}>{kindMeta.description}</p>
        </fieldset>

        <div className={styles.field}>
          <label className={styles.label} htmlFor={captionId}>
            Legenda
          </label>
          <textarea
            id={captionId}
            className={styles.textarea}
            value={draft.caption}
            maxLength={CAPTION_MAX_LENGTH + 40}
            placeholder="Conte o que você fez, para quem e o que mudou. Sem telefone, preço na legenda ou dados do cliente."
            onChange={(event) =>
              setDraft((current) => ({ ...current, caption: event.target.value }))
            }
            onBlur={() => setTouched(true)}
            aria-describedby={`${captionId}-count`}
            data-composer-error={showErrors && Boolean(validation.errors.caption) ? "true" : undefined}
            tabIndex={showErrors && validation.errors.caption ? -1 : undefined}
            aria-invalid={showErrors && Boolean(validation.errors.caption)}
          />
          <span
            id={`${captionId}-count`}
            className={`${styles.counter} ${validation.captionLength > CAPTION_MAX_LENGTH ? styles.counterOver : ""}`}
          >
            {validation.captionLength}/{CAPTION_MAX_LENGTH}
          </span>
          {showErrors && validation.errors.caption ? (
            <p className={styles.errorText} role="alert">
              {validation.errors.caption}
            </p>
          ) : null}
        </div>

        <div className={styles.field}>
          <span className={styles.label}>Imagens</span>
          {realMode ? (
            <p className={styles.hint}>
              Publicações com imagem (resultado, antes/depois, produto e portfólio) entram quando
              o pipeline de upload for liberado. Por enquanto, publique os tipos de texto:
              serviço, novidade e dica.
            </p>
          ) : (
            <>
              <p className={styles.hint}>
                Até {MAX_MEDIA_ITEMS} imagens, sem telefone, preço estampado, marca d&apos;água ou
                dado de cliente. A proporção é detectada automaticamente.
              </p>

          <input
            ref={fileInputRef}
            className={styles.uploadInput}
            id="composer-media"
            type="file"
            accept="image/*"
            multiple
            onChange={(event) => void handleFiles(event.target.files)}
          />
          <label className={styles.uploadZone} htmlFor="composer-media">
            <strong>Escolher imagens</strong>
            <span>JPG, PNG ou WebP · até {MAX_MEDIA_ITEMS} arquivos</span>
          </label>

          {draft.media.length > 0 ? (
            <div className={styles.mediaList}>
              {draft.media.map((item, index) => {
                const altId = `${altIdPrefix}-${index}`;
                return (
                  <div className={styles.mediaItem} key={`${item.url}-${index}`}>
                    {item.url ? (
                      // eslint-disable-next-line @next/next/no-img-element -- prévia local (blob:) não passa pelo otimizador
                      <img className={styles.mediaThumb} src={item.url} alt="" />
                    ) : null}
                    <div className={styles.mediaItemRow}>
                      <span className={styles.hint}>
                        {item.aspect === "portrait"
                          ? "Vertical 4:5"
                          : item.aspect === "landscape"
                            ? "Horizontal 16:10"
                            : "Quadrada"}
                      </span>
                      <button type="button" className={styles.linkButton} onClick={() => removeMedia(index)}>
                        Remover
                      </button>
                    </div>
                    <label className={styles.label} htmlFor={altId}>
                      Descrição da imagem {index + 1}
                    </label>
                    <input
                      id={altId}
                      className={styles.input}
                      value={item.alt}
                      maxLength={MEDIA_ALT_MAX_LENGTH}
                      placeholder="O que aparece na imagem? (para quem usa leitor de tela)"
                      onChange={(event) => updateMedia(index, { alt: event.target.value })}
                      onBlur={() => setTouched(true)}
                      aria-invalid={showErrors && item.alt.trim().length < 6}
                    />
                  </div>
                );
              })}
            </div>
          ) : null}

              {showErrors && (validation.errors.media || validation.errors.mediaAlt) ? (
                <p className={styles.errorText} role="alert" data-composer-error="true" tabIndex={-1}>
                  {validation.errors.media ?? validation.errors.mediaAlt}
                </p>
              ) : null}
            </>
          )}
        </div>

        {services.length > 0 ? (
          <div className={styles.field}>
            <label className={styles.label} htmlFor="composer-service">
              Serviço relacionado (opcional)
            </label>
            <select
              id="composer-service"
              className={styles.select}
              value={draft.serviceId ?? ""}
              onChange={(event) =>
                setDraft((current) => ({ ...current, serviceId: event.target.value || null }))
              }
            >
              <option value="">Sem serviço vinculado</option>
              {services.map((service) => (
                <option key={service.id} value={service.id}>
                  {service.name}
                </option>
              ))}
            </select>
            <p className={styles.hint}>
              O vínculo dá contexto e leva o leitor ao agendamento. Não altera o serviço.
            </p>
          </div>
        ) : null}

        {draft.kind === "product" ? (
          <div className={styles.field}>
            <label className={styles.label} htmlFor="composer-product">
              Nome do produto
            </label>
            <input
              id="composer-product"
              className={styles.input}
              value={draft.productName ?? ""}
              onChange={(event) =>
                setDraft((current) => ({ ...current, productName: event.target.value }))
              }
              aria-invalid={showErrors && Boolean(validation.errors.product)}
            />
            {showErrors && validation.errors.product ? (
              <p className={styles.errorText} role="alert">
                {validation.errors.product}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className={styles.publishBar}>
          <button type="submit" className={styles.primaryButton} disabled={phase === "publishing"}>
            {phase === "publishing" ? (realMode ? "Publicando…" : "Preparando prévia…") : realMode ? "Publicar" : "Revisar e publicar"}
          </button>
          <Link
            className={styles.ghostButton}
            href="/social"
            onClick={(event) => {
              if (!confirmLeave()) event.preventDefault();
            }}
          >
            Cancelar
          </Link>
        </div>
        {submitError ? (
          <p className={styles.errorText} role="alert">
            {submitError}
          </p>
        ) : null}
        <p className={styles.hint}>
          {realMode
            ? "Publicação real: o texto vai para o seu perfil social. Mídia e moderação avançada chegam nas próximas etapas."
            : "Publicação real depende do schema social aprovado. Nesta demonstração, a revisão não grava nada. O rascunho não sobrevive a recarregar a página — ao sair com alterações, pedimos confirmação para evitar perda acidental."}
        </p>
      </form>

      <aside className={styles.previewPane} aria-label="Prévia da publicação">
        <span className={styles.previewLabel}>Prévia</span>
        <article className={styles.postCard}>
          <div className={styles.postHead}>
            <span className={styles.avatar} aria-hidden="true">
              {authorName
                .split(" ")
                .filter(Boolean)
                .slice(0, 2)
                .map((part) => part[0]?.toUpperCase())
                .join("")}
            </span>
            <div className={styles.postHeadCopy}>
              <span className={styles.authorLink}>{authorName}</span>
              <p className={styles.authorMeta}>Seu perfil · agora</p>
            </div>
            <span className={styles.kindBadge}>
              <span aria-hidden="true">{kindMeta.glyph}</span> {kindMeta.shortLabel}
            </span>
          </div>

          {draft.media[0]?.url ? (
            <div
              className={`${styles.mediaFrame} ${
                draft.media[0].aspect === "portrait"
                  ? styles.aspectPortrait
                  : draft.media[0].aspect === "landscape"
                    ? styles.aspectLandscape
                    : styles.aspectSquare
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- prévia local (blob:) */}
              <img src={draft.media[0].url} alt={draft.media[0].alt || ""} />
            </div>
          ) : null}

          <div className={styles.postBody}>
            <p className={styles.caption}>
              {draft.caption.trim() || "Sua legenda aparece aqui, com a mesma tipografia do feed."}
            </p>
            {selectedService ? (
              <div className={styles.serviceStrip}>
                <div className={styles.serviceCopy}>
                  <span className={styles.serviceLabel}>Serviço relacionado</span>
                  <span className={styles.serviceName}>{selectedService.name}</span>
                  <span className={styles.serviceMeta}>
                    {[formatDuration(selectedService.durationMinutes), formatPrice(selectedService.priceCents)]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        </article>
        <p className={styles.hint}>
          Publicações verticais usam o enquadramento 4:5 no celular e 5:4 no desktop, sem corte
          do conteúdo central.
        </p>
      </aside>
    </div>
  );
}
