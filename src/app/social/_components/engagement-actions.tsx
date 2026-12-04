"use client";

/**
 * Controles de engajamento e segurança do Marcou Social (Issues #93 e #103).
 *
 * Otimista com reconciliação pelo servidor: o estado devolvido pela RPC é a
 * verdade (contadores transacionais), e o rollback restaura o estado anterior
 * em erro. Rótulos acessíveis explícitos — nenhuma ação depende só de ícone.
 * Sem backend/auth, os componentes não são montados pelas páginas.
 */
import { useState, useTransition } from "react";
import styles from "../social.module.css";
import {
  removeCommentAction,
  reportAction,
  setMuteAction,
  submitCommentAction,
  toggleBlockAction,
  toggleFollowAction,
  toggleLikeAction,
  toggleSaveAction,
  type EngagementResult,
} from "../actions";

export interface LikeSaveBarProps {
  postId: string;
  initialLiked: boolean;
  initialLikeCount: number;
  initialSaved: boolean;
}

export function LikeSaveBar({
  postId,
  initialLiked,
  initialLikeCount,
  initialSaved,
}: LikeSaveBarProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState({
    liked: initialLiked,
    likeCount: initialLikeCount,
    saved: initialSaved,
  });

  function run(
    optimistic: typeof state,
    action: () => Promise<EngagementResult>,
    revert: () => void,
    fallback: string,
  ) {
    setState(optimistic);
    startTransition(async () => {
      const result = await action();
      if (result.ok && result.state) {
        const likeCount = Number(result.state.likeCount);
        const active = result.state.active;
        const saved = result.state.saved;
        setState((current) => ({
          liked: typeof active === "boolean" ? active : current.liked,
          likeCount: Number.isFinite(likeCount) && likeCount >= 0 ? likeCount : current.likeCount,
          saved: typeof saved === "boolean" ? saved : current.saved,
        }));
        setFeedback(null);
        return;
      }
      revert();
      setFeedback(result.message ?? fallback);
    });
  }

  return (
    <>
      <button
        type="button"
        aria-pressed={state.liked}
        disabled={pending}
        onClick={() =>
          run(
            {
              liked: !state.liked,
              likeCount: state.likeCount + (state.liked ? -1 : 1),
              saved: state.saved,
            },
            () => toggleLikeAction(postId),
            () => setState(state),
            "Não foi possível registrar a curtida.",
          )
        }
      >
        {state.liked ? "♥ Curtido" : "♡ Curtir"}
        <span aria-hidden="true"> · </span>
        <span>{state.likeCount}</span>
        <span className="sr-only"> curtidas</span>
      </button>

      <button
        type="button"
        aria-pressed={state.saved}
        disabled={pending}
        onClick={() =>
          run(
            { ...state, saved: !state.saved },
            () => toggleSaveAction(postId),
            () => setState(state),
            "Não foi possível salvar a publicação.",
          )
        }
      >
        {state.saved ? "★ Salvo" : "☆ Salvar"}
      </button>

      <p role="status" aria-live="polite" className={styles.actionFeedback}>
        {pending ? "Atualizando…" : (feedback ?? "")}
      </p>
    </>
  );
}

export interface FollowButtonProps {
  providerId: string;
  initialFollowing: boolean;
  initialFollowerCount: number;
}

export function FollowButton({
  providerId,
  initialFollowing,
  initialFollowerCount,
}: FollowButtonProps) {
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [state, setState] = useState({
    following: initialFollowing,
    count: initialFollowerCount,
  });

  return (
    <>
      <button
        type="button"
        aria-pressed={state.following}
        disabled={pending}
        onClick={() => {
          const previous = state;
          setState({
            following: !state.following,
            count: state.count + (state.following ? -1 : 1),
          });
          startTransition(async () => {
            const result = await toggleFollowAction(providerId);
            const following = result.state?.following;
            const count = Number(result.state?.followerCount);
            if (result.ok && typeof following === "boolean") {
              setState({
                following,
                count: Number.isFinite(count) && count >= 0 ? count : previous.count,
              });
              setFeedback(null);
              return;
            }
            setState(previous);
            setFeedback(result.message ?? "Não foi possível seguir o perfil.");
          });
        }}
      >
        {state.following ? "Seguindo" : "Seguir"}
        <span aria-hidden="true"> · </span>
        <span>{state.count}</span>
        <span className="sr-only"> seguidores</span>
      </button>
      <p role="status" aria-live="polite" className={styles.actionFeedback}>
        {feedback ?? ""}
      </p>
    </>
  );
}

export interface CommentSectionProps {
  postId: string;
  initialItems: Array<{ id: string; body: string; authorName: string; mine: boolean }>;
  initialHasMore: boolean;
  initialCount: number;
}

export function CommentSection({
  postId,
  initialItems,
  initialHasMore,
  initialCount,
}: CommentSectionProps) {
  const [comments, setComments] = useState(initialItems);
  const [count, setCount] = useState(initialCount);
  const [hasMore] = useState(initialHasMore);
  const [body, setBody] = useState("");
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);

  return (
    <section aria-label={`Comentários (${count})`} className={styles.commentSection}>
      <h2>Comentários <span aria-hidden="true">·</span> <span>{count}</span></h2>

      {comments.length === 0 ? (
        <p className={styles.commentEmpty}>Nenhum comentário ainda. Comece a conversa.</p>
      ) : (
        <ul>
          {comments.map((comment) => (
            <li key={comment.id}>
              <p>
                <strong>{comment.authorName}</strong> {comment.body}
              </p>
              {comment.mine ? (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    const previous = comments;
                    setComments(comments.filter((c) => c.id !== comment.id));
                    setCount((current) => Math.max(0, current - 1));
                    startTransition(async () => {
                      const result = await removeCommentAction(comment.id);
                      if (result.ok) {
                        setFeedback("Comentário removido.");
                        return;
                      }
                      setComments(previous);
                      setCount((current) => current + 1);
                      setFeedback(result.message ?? "Não foi possível remover o comentário.");
                    });
                  }}
                >
                  Remover
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {hasMore ? (
        <p className={styles.commentEmpty}>Comentários mais antigos não exibidos nesta página.</p>
      ) : null}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          const previous = { comments, count };
          const text = body.trim();
          if (text.length === 0) {
            setFeedback("Escreva um comentário antes de enviar.");
            return;
          }
          startTransition(async () => {
            const result = await submitCommentAction(postId, text);
            const commentId = result.state?.commentId;
            const newCount = Number(result.state?.commentCount);
            if (result.ok && typeof commentId === "string") {
              setComments([
                ...comments,
                { id: commentId, body: text, authorName: "Você", mine: true },
              ]);
              setCount(Number.isFinite(newCount) && newCount >= 0 ? newCount : count + 1);
              setBody("");
              setFeedback("Comentário publicado.");
              return;
            }
            setComments(previous.comments);
            setCount(previous.count);
            setFeedback(result.message ?? "Não foi possível publicar o comentário.");
          });
        }}
      >
        <label htmlFor={`comment-body-${postId}`}>Escrever comentário</label>
        <textarea
          id={`comment-body-${postId}`}
          value={body}
          maxLength={600}
          rows={3}
          onChange={(event) => setBody(event.target.value)}
          placeholder="Comente com respeito; este comentário é público."
        />
        <button type="submit" disabled={pending || body.trim().length === 0}>
          {pending ? "Enviando…" : "Comentar"}
        </button>
      </form>

      <p role="status" aria-live="polite" className={styles.actionFeedback}>
        {feedback ?? ""}
      </p>
    </section>
  );
}

export interface SafetyMenuProps {
  providerId: string;
  reportTargetKind: "profile" | "post";
  reportTargetId: string;
}

export function SafetyMenu({ providerId, reportTargetKind, reportTargetId }: SafetyMenuProps) {
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [reason, setReason] = useState("spam");
  const [description, setDescription] = useState("");

  return (
    <details className={styles.safetyMenu}>
      <summary>Opções de segurança</summary>
      <div>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            startTransition(async () => {
              const result = await toggleBlockAction(providerId);
              const blocked = result.state?.blocked;
              setFeedback(
                result.ok && blocked === true
                  ? "Perfil bloqueado: vocês não se veem no feed nem podem se seguir."
                  : result.ok
                    ? "Bloqueio removido."
                    : (result.message ?? "Não foi possível atualizar o bloqueio."),
              );
            });
          }}
        >
          Bloquear / desbloquear
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            startTransition(async () => {
              const result = await setMuteAction(providerId, true);
              const muted = result.state?.muted;
              setFeedback(
                result.ok && muted === true
                  ? "Perfil silenciado no seu feed."
                  : (result.message ?? "Não foi possível silenciar."),
              );
            });
          }}
        >
          Silenciar no meu feed
        </button>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            startTransition(async () => {
              const result = await reportAction(reportTargetKind, reportTargetId, reason, description);
              const status = result.state?.status;
              setFeedback(
                result.ok && typeof status === "string"
                  ? `Denúncia registrada (${status}). Nenhuma ação é aplicada sem moderação.`
                  : (result.message ?? "Não foi possível registrar a denúncia."),
              );
              setDescription("");
            });
          }}
        >
          <label htmlFor={`report-reason-${reportTargetId}`}>Motivo da denúncia</label>
          <select
            id={`report-reason-${reportTargetId}`}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          >
            <option value="spam">Spam</option>
            <option value="harassment">Assédio</option>
            <option value="inappropriate_content">Conteúdo inadequado</option>
            <option value="impersonation">Falsidade de identidade</option>
            <option value="other">Outro</option>
          </select>
          <label htmlFor={`report-description-${reportTargetId}`}>
            Descrição (opcional, até 1000 caracteres)
          </label>
          <textarea
            id={`report-description-${reportTargetId}`}
            rows={3}
            maxLength={1000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          <button type="submit" disabled={pending}>
            {pending ? "Enviando…" : "Denunciar"}
          </button>
        </form>

        <p role="status" aria-live="polite" className={styles.actionFeedback}>
          {feedback ?? ""}
        </p>
      </div>
    </details>
  );
}
