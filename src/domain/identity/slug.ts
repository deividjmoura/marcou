/**
 * Normalização e validação de slug/handle público do profissional.
 *
 * O slug é a identidade pública estável do provider (`providers.slug`) e
 * alimenta a rota canônica `/p/{slug}`. Nunca é papel nem autorização.
 * Papel profissional continua derivado apenas de `providers.owner_id = auth.uid()`.
 */

/** Lista de palavras reservadas que não podem ser usadas como slug público. */
export const RESERVED_PROVIDER_SLUGS = new Set<string>([
  // Rotas e áreas da aplicação
  "admin",
  "api",
  "app",
  "auth",
  "callback",
  "confirm",
  "consentimento",
  "documentos",
  "explorar",
  "feed",
  "inicio",
  "login",
  "logout",
  "me",
  "meus-agendamentos",
  "minha-conta",
  "notificacoes",
  "p",
  "painel",
  "perfil",
  "privacidade",
  "reserva",
  "reservas",
  "settings",
  "static",
  "termos",
  "cadastro",
  "esqueci-senha",
  "redefinir-senha",
  "diretrizes-da-comunidade",
  "politica-de-conteudo-e-avaliacoes",
  // Marca e operação
  "marcou",
  "marcoou",
  "suporte",
  "support",
  "help",
  "ajuda",
  "status",
  "health",
  "www",
  "root",
  "null",
  "undefined",
  "system",
  "owner",
  "moderacao",
  "moderation",
  "report",
  "denuncia",
]);

const SLUG_PATTERN = /^[a-z0-9]+([a-z0-9-]*[a-z0-9])?$/;

export type SlugValidationResult =
  | { ok: true; slug: string }
  | {
      ok: false;
      reason:
        | "empty"
        | "too_short"
        | "too_long"
        | "invalid_format"
        | "reserved";
    };

/**
 * Normaliza um valor de entrada para o formato canônico de slug:
 * minúsculas, trim, espaços/underscores viram hífen, hífens repetidos colapsam.
 */
export function normalizeProviderSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s_-]/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function isReservedProviderSlug(slug: string): boolean {
  return RESERVED_PROVIDER_SLUGS.has(slug);
}

/**
 * Valida e normaliza um slug de provider.
 * Comprimento: 3–48 (alinhado a `providerInputSchema`).
 * Nomes reservados (mesmo curtos como `p` ou `me`) são rejeitados antes do mínimo.
 */
export function validateProviderSlug(raw: string): SlugValidationResult {
  if (typeof raw !== "string" || raw.trim() === "") {
    return { ok: false, reason: "empty" };
  }

  const slug = normalizeProviderSlug(raw);

  if (slug.length === 0) {
    return { ok: false, reason: "empty" };
  }

  // Reservados antes do comprimento: `p`, `me` etc. seriam too_short e mascarariam a causa.
  if (isReservedProviderSlug(slug)) {
    return { ok: false, reason: "reserved" };
  }

  if (slug.length < 3) {
    return { ok: false, reason: "too_short" };
  }
  if (slug.length > 48) {
    return { ok: false, reason: "too_long" };
  }
  if (!SLUG_PATTERN.test(slug)) {
    return { ok: false, reason: "invalid_format" };
  }

  return { ok: true, slug };
}

/** Mensagens amigáveis para UI / Server Actions. */
export function providerSlugErrorMessage(
  reason: Exclude<SlugValidationResult, { ok: true }>["reason"],
): string {
  switch (reason) {
    case "empty":
      return "Informe um endereço público para o perfil.";
    case "too_short":
      return "O endereço público precisa ter pelo menos 3 caracteres.";
    case "too_long":
      return "O endereço público pode ter no máximo 48 caracteres.";
    case "invalid_format":
      return "Use apenas letras minúsculas, números e hífens.";
    case "reserved":
      return "Esse endereço público está reservado. Escolha outro.";
    default:
      return "Endereço público inválido.";
  }
}
