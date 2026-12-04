/**
 * Contrato de segurança pessoal (Issue #103) — camada pura, sem I/O.
 *
 * Espelha as constraints e RPCs criadas por
 * `supabase/migrations/20261204140000_social_safety_blocks_mutes_reports.sql`:
 *
 *   * bloqueio e silêncio são direcionais e da própria conta (ator sempre
 *     `auth.uid()` no servidor; nunca um id enviado pelo cliente);
 *   * bloqueio é aplicado no servidor (follow/reação/comentário entre pares
 *     em qualquer direção) e NUNCA altera reserva ativa;
 *   * silêncio não restringe ações do outro — filtragem de leitura fica nas
 *     superfícies do visualizador (#94/#95);
 *   * denúncia é única por (denunciante, publicação), com motivo do catálogo
 *     e detalhe opcional; a fila é invisível ao cliente (#105 consome) e o
 *     denunciado nunca descobre o denunciante por API.
 */

export const SOCIAL_REPORT_REASONS = [
  "spam",
  "harassment",
  "inappropriate_content",
  "impersonation",
  "other",
] as const;

export type SocialReportReason = (typeof SOCIAL_REPORT_REASONS)[number];

/** Rótulos pt-BR para a UI de denúncia (catálogo do banco é o valor canônico). */
export const SOCIAL_REPORT_REASON_LABELS: Record<SocialReportReason, string> = {
  spam: "Spam ou conteúdo repetido",
  harassment: "Assédio ou discurso de ódio",
  inappropriate_content: "Conteúdo impróprio para o trabalho exibido",
  impersonation: "Falsidade de identidade ou serviço",
  other: "Outro motivo",
};

export const REPORT_DETAILS_MAX_LENGTH = 500;

/** Resultado de `block_social_account` / `unblock_social_account`. */
export interface SocialBlockResult {
  blocked: boolean;
}

/** Resultado de `mute_social_account` / `unmute_social_account`. */
export interface SocialMuteResult {
  muted: boolean;
}

/** Resultado de `report_social_post` — confirmação ao denunciante. */
export interface SocialReportResult {
  reportId: string;
  alreadyReported: boolean;
}

export type ReportReasonValidation =
  | { valid: true; reason: SocialReportReason }
  | { valid: false; error: string };

/** Restringe o motivo ao catálogo do banco (CHECK) antes da chamada. */
export function validateReportReason(raw: string): ReportReasonValidation {
  if (
    (SOCIAL_REPORT_REASONS as readonly string[]).includes(raw) === false
  ) {
    return { valid: false, error: "Selecione um motivo válido para a denúncia." };
  }
  return { valid: true, reason: raw as SocialReportReason };
}

export type ReportDetailsValidation =
  | { valid: true; details: string | null }
  | { valid: false; error: string };

/**
 * Normaliza o detalhe opcional da denúncia: ausente/branco → `null` (o banco
 * aceita `null`; string vazia viola o CHECK entre 1 e 500).
 */
export function validateReportDetails(
  raw: string | null | undefined,
): ReportDetailsValidation {
  if (raw === null || raw === undefined) {
    return { valid: true, details: null };
  }
  const details = raw.trim();
  if (details.length < 1) {
    return { valid: true, details: null };
  }
  if (details.length > REPORT_DETAILS_MAX_LENGTH) {
    return {
      valid: false,
      error: `Os detalhes devem ter até ${REPORT_DETAILS_MAX_LENGTH} caracteres.`,
    };
  }
  return { valid: true, details: details };
}
