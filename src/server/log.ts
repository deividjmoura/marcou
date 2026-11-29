import "server-only";

/**
 * G11 — log estruturado, uma linha JSON por evento.
 *
 * Por que não `console.error(mensagem, objeto)`: no runtime serverless o
 * console já é capturado como log, mas objetos livres podem carregar PII,
 * tokens e mensagens de erro de bibliotecas. Aqui só passam campos
 * allowlisted, e qualquer chave sensível é redigida antes da serialização.
 *
 * Não há integração externa (Sentry/Datadog/alertas) nesta etapa: isso depende
 * de decisão do responsável (D9) e está registrado em `docs/OBSERVABILIDADE.md`.
 */

export type LogLevel = "info" | "warn" | "error";

export type LogFields = Record<string, unknown>;

const SENSITIVE_KEY_PATTERN =
  /(secret|token|password|senha|authorization|cookie|apikey|api_key|service_role|email|e-?mail|phone|telefone|subject|subject_hash|ip$|address)/i;

const MAX_STRING_LENGTH = 200;

export function redactValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return value.length > MAX_STRING_LENGTH
      ? `${value.slice(0, MAX_STRING_LENGTH)}…`
      : value;
  }
  if (Array.isArray(value)) return value.map(redactValue);
  if (typeof value === "object") return redactFields(value as LogFields);
  return value;
}

/** Redige chaves sensíveis e normaliza objetos aninhados. */
export function redactFields(fields: LogFields): LogFields {
  const safe: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    safe[key] = SENSITIVE_KEY_PATTERN.test(key) ? "[redacted]" : redactValue(value);
  }
  return safe;
}

/**
 * Resumo de erro sem mensagem bruta: a mensagem pode conter SQL, URL com
 * token, e-mail do usuário ou detalhe de provedor.
 */
export function errorSummary(error: unknown): LogFields {
  if (error instanceof Error) {
    const digest = (error as Error & { digest?: unknown }).digest;
    return {
      errorName: error.name,
      ...(typeof digest === "string" ? { digest } : {}),
    };
  }
  return { errorName: typeof error };
}

/**
 * Emite um evento estruturado. `event` deve ser estável (ex.:
 * `rate_limit_blocked`) para permitir agregação/alerta sem parsing de texto.
 */
export function logEvent(
  level: LogLevel,
  event: string,
  fields: LogFields = {},
  sink: Pick<Console, "info" | "warn" | "error"> = console,
): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...redactFields(fields),
  });
  sink[level](line);
}

/** Atalho para falhas: evita vazar `error.message` por acidente. */
export function logError(event: string, error: unknown, fields: LogFields = {}): void {
  logEvent("error", event, { ...fields, ...errorSummary(error) });
}
