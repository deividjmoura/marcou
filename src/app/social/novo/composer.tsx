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
import { createPostAction, setPostStatusAction } from "../actions";
import { savePostMediaAction } from "./actions";

export interface ComposerServiceOption {
  id: string;
  name: string;
  durationMinutes: number | null;
  priceCents: number | null;
}

interface ComposerProps {
  services: ComposerServiceOption[];
  authorName: string;
  /** Backend real + conta autenticada com perfil profissional. */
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
  service: "Exige um serviço ativo cadastrado no painel.",
};

export function Composer({
  services,
  authorName,
  realMode = false,
  profileSlug = null,
}: ComposerProps) {
  const [draft, setDraft] = useState<ComposerDraft>(() => ({
    ...EMPTY_COMPOSER_DRAFT,
    kind: realMode ? "tip" : EMPTY_COMPOSER_DRAFT.kind,
  }));
  const [touched, setTouched] = useState(false);
  const [phase, setPhase] = useState<"editing" | "publishing" | "published" | "draft_saved">(
    "editing",
  );
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [savedPostId, setSavedPostId] = useState<string | null>(null);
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
      next.push({ url, alt: "", aspect, file });
    }

    setDraft((current) => ({
      ...current,
      media: [...current.media, ...next].slice(0, MAX_MEDIA_ITEMS),
    }));
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function resetDraft() {
    for (const item of draft.media) {
      if (item.url?.startsWith("blob:")) URL.revokeObjectURL(item.url);
    }
    objectUrls.current = [];
    setDraft({
      ...EMPTY_COMPOSER_DRAFT,
      kind: realMode ? "tip" : EMPTY_COMPOSER_DRAFT.kind,
    });
    setTouched(false);
    setSubmitError(null);
    setSavedPostId(null);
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
      window.setTimeout(() => setPhase("published"), 450);
      return;
    }

    const createResult = await createPostAction(
      draft.kind,
      draft.caption,
      draft.serviceId ?? null,
      null,
      draft.kind === "product" ? (draft.productName ?? null) : null,
    );
    if (!createResult.ok) {
      setPhase("editing");
      setSubmitError(createResult.message ?? "Não foi possível publicar.");
      return;
    }

    const createdId =
      typeof createResult.state?.id === "string" ? createResult.state.id : null;
    const createdStatus =
      typeof createResult.state?.status === "string" ? createResult.state.status : null;
    setSavedPostId(createdId);

    // Se o post possui arquivos selecionados (ou exige mídia), inspeciona e
    // anexa pelo pipeline obrigatório antes de liberar como publicado.
    const filesToUpload = draft.media.filter((item): item is ComposerMediaDraft & { file: File } =>
      Boolean(item.file),
    );

    if (createdId && filesToUpload.length > 0) {
      const formData = new FormData();
      formData.set("postId", createdId);
      for (const item of filesToUpload) {
        formData.append("images", item.file);
        formData.append("alt", item.alt.trim());
      }
      const mediaResult = await savePostMediaAction({ status: "idle", message: "" }, formData);
      if (mediaResult.status !== "success") {
        setPhase("draft_saved");
        setSubmitError(mediaResult.message);
        return;
      }

      if (createdStatus === "draft") {
        const publishResult = await setPostStatusAction(createdId, "published");
        if (!publishResult.ok) {
          setPhase("draft_saved");
          setSubmitError(
            publishResult.message ?? "Imagens salvas no rascunho; revise para publicar.",
          );
          return;
        }
      }
    } else if (createdStatus === "draft") {
      setPhase("draft_saved");
      return;
    }

    setPhase("published");
  }

  if (phase === "published" || phase === "draft_saved") {
    return (
      <section className={styles.formCard} aria-live="polite">
        <div className={styles.successCard}>
          {!realMode ? (
            <>
              <strong>Prévia da publicação concluída</strong>
              <span>
                A interface está pronta, mas <b>nada foi enviado ao servidor</b>: entre na sua
                conta profissional com a rede social ativa para publicar de verdade.
              </span>
            </>
          ) : phase === "draft_saved" ? (
            <>
              <strong>Rascunho salvo</strong>
              <span>
                {submitError ??
                  "Seu rascunho foi salvo. Ajuste as imagens para concluir a publicação."}
              </span>
            </>
          ) : (
            <>
              <strong>Publicação criada</strong>
              <span>
                Publicada no seu perfil social com inspeção de mídia concluída quando
                aplicável.
              </span>
            </>
          )}
        </div>
        <div className={styles.publishBar}>
          <button type="button" className={styles.primaryButton} onClick={resetDraft}>
            Criar outra publicação
          </button>
          {realMode && phase === "draft_saved" && savedPostId ? (
            <Link className={styles.ghostButton} href={`/social/novo/midia/${savedPostId}`}>
              Gerenciar imagens do rascunho
            </Link>
          ) : null}
          <Link className={styles.ghostButton} href="/social">
            Voltar para o feed
          </Link>
          {realMode && phase === "published" && profileSlug ? (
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
              const disabledServiceKind =
                realMode && meta.kind === "service" && services.length === 0;
              return (
                <button
                  key={meta.kind}
                  type="button"
                  disabled={disabledServiceKind}
                  className={`${styles.kindOption} ${active ? styles.kindOptionActive : ""}`}
                  aria-pressed={active}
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
            data-composer-error={
              showErrors && Boolean(validation.errors.caption) ? "true" : undefined
            }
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
          <p className={styles.hint}>
            Até {MAX_MEDIA_ITEMS} imagens JPEG, PNG ou WebP (máx. 5 MiB cada), sem telefone,
            preço estampado, marca d&apos;água ou dado de cliente. No modo real, toda imagem
            passa por inspeção automática antes de ir ao ar.
          </p>

          <input
            ref={fileInputRef}
            className={styles.uploadInput}
            id="composer-media"
            type="file"
            accept="image/jpeg,image/png,image/webp"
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
                      <button
                        type="button"
                        className={styles.linkButton}
                        onClick={() => removeMedia(index)}
                      >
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
            <p
              className={styles.errorText}
              role="alert"
              data-composer-error="true"
              tabIndex={-1}
            >
              {validation.errors.media ?? validation.errors.mediaAlt}
            </p>
          ) : null}
        </div>

        {services.length > 0 || draft.kind === "service" ? (
          <div className={styles.field}>
            <label className={styles.label} htmlFor="composer-service">
              {draft.kind === "service"
                ? "Serviço divulgado (obrigatório)"
                : "Serviço relacionado (opcional)"}
            </label>
            <select
              id="composer-service"
              className={styles.select}
              value={draft.serviceId ?? ""}
              onChange={(event) =>
                setDraft((current) => ({ ...current, serviceId: event.target.value || null }))
              }
              aria-invalid={showErrors && Boolean(validation.errors.service)}
              data-composer-error={
                showErrors && Boolean(validation.errors.service) ? "true" : undefined
              }
            >
              <option value="">
                {draft.kind === "service" ? "Selecione um serviço" : "Sem serviço vinculado"}
              </option>
              {services.map((service) => (
                <option key={service.id} value={service.id}>
                  {service.name}
                </option>
              ))}
            </select>
            {showErrors && validation.errors.service ? (
              <p className={styles.errorText} role="alert">
                {validation.errors.service}
              </p>
            ) : null}
            <p className={styles.hint}>
              O vínculo dá contexto e leva o leitor direto ao agendamento com o serviço já
              selecionado.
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
              data-composer-error={
                showErrors && Boolean(validation.errors.product) ? "true" : undefined
              }
            />
            {showErrors && validation.errors.product ? (
              <p className={styles.errorText} role="alert">
                {validation.errors.product}
              </p>
            ) : null}
          </div>
        ) : null}

        {submitError ? (
          <p className={styles.errorText} role="alert">
            {submitError}
          </p>
        ) : null}

        <div className={styles.publishBar}>
          <button
            type="submit"
            className={styles.primaryButton}
            disabled={phase === "publishing"}
          >
            {phase === "publishing"
              ? realMode
                ? "Publicando…"
                : "Preparando prévia…"
              : realMode
                ? "Publicar"
                : "Revisar e publicar"}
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
        <p className={styles.hint}>
          {realMode
            ? "Ao publicar, o conteúdo fica visível no seu perfil social se este estiver publicado no painel."
            : "Nesta demonstração, a revisão não grava nada. Ao sair com alterações, pedimos confirmação para evitar perda acidental."}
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
            {draft.productName?.trim() ? (
              <div className={styles.serviceStrip}>
                <div className={styles.serviceCopy}>
                  <span className={styles.serviceLabel}>Produto</span>
                  <span className={styles.serviceName}>{draft.productName.trim()}</span>
                </div>
              </div>
            ) : null}
            {selectedService ? (
              <div className={styles.serviceStrip}>
                <div className={styles.serviceCopy}>
                  <span className={styles.serviceLabel}>Serviço relacionado</span>
                  <span className={styles.serviceName}>{selectedService.name}</span>
                  <span className={styles.serviceMeta}>
                    {[
                      formatDuration(selectedService.durationMinutes),
                      formatPrice(selectedService.priceCents),
                    ]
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
