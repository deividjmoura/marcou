/**
 * Compartilhamento real: Web Share API quando disponível, cópia do link como
 * fallback. Nada aqui é decorativo — cada retorno vira feedback acessível na
 * interface (`aria-live`), inclusive quando o usuário cancela.
 */

export interface ShareTarget {
  title: string;
  text?: string;
  url: string;
}

export type ShareOutcome =
  | { status: "shared" }
  | { status: "copied" }
  | { status: "cancelled" }
  | { status: "failed"; reason: "share_error" | "copy_blocked" | "unavailable" };

export interface ShareDependencies {
  share?: (data: ShareTarget) => Promise<void>;
  copy?: (text: string) => Promise<void>;
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

export async function shareOrCopy(
  target: ShareTarget,
  deps: ShareDependencies,
): Promise<ShareOutcome> {
  if (deps.share) {
    try {
      await deps.share(target);
      return { status: "shared" };
    } catch (error) {
      // Cancelar a folha de compartilhamento não é falha e não deve ser
      // convertido em cópia forçada.
      if (isAbortError(error)) return { status: "cancelled" };
      // Falha real: ainda tentamos o fallback por cópia abaixo.
    }
  }

  if (deps.copy) {
    try {
      await deps.copy(target.url);
      return { status: "copied" };
    } catch {
      return { status: "failed", reason: "copy_blocked" };
    }
  }

  return { status: "failed", reason: "unavailable" };
}

/** Dependências a partir do navegador, com feature detection explícita. */
export function browserShareDependencies(): ShareDependencies {
  if (typeof navigator === "undefined") return {};

  const share =
    typeof navigator.share === "function"
      ? (data: ShareTarget) =>
          navigator.share({
            title: data.title,
            text: data.text,
            url: data.url,
          })
      : undefined;

  const copy =
    typeof navigator.clipboard?.writeText === "function"
      ? (text: string) => navigator.clipboard.writeText(text)
      : undefined;

  return { share, copy };
}

/** Mensagem de feedback por resultado (também usada nos testes). */
export function shareFeedback(outcome: ShareOutcome): string {
  switch (outcome.status) {
    case "shared":
      return "Compartilhado.";
    case "copied":
      return "Link copiado para a área de transferência.";
    case "cancelled":
      return "Compartilhamento cancelado.";
    case "failed":
      return outcome.reason === "unavailable"
        ? "Seu navegador não permite compartilhar aqui. Copie o endereço da barra."
        : "Não foi possível copiar o link. Copie o endereço da barra.";
  }
}
