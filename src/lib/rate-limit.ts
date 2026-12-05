/**
 * G2/D9 — contrato puro do rate limiting (sem I/O, testável).
 *
 * As políticas vivem aqui para que limites e janelas sejam revisados em um só
 * lugar. O contador real é o PostgreSQL (`public.consume_rate_limit`, migration
 * `20261129000000_rate_limit_buckets.sql`), porque a aplicação roda em funções
 * serverless com memória independente por instância.
 *
 * Regra de produto: proteger contra automação/abuso sem bloquear o uso
 * legítimo. Os limites abaixo são por sujeito (IP + identificador), por janela
 * fixa, e só valem para rotas sensíveis — páginas públicas continuam abertas.
 */

export interface RateLimitPolicy {
  /** Nome estável do bucket (formato exigido pelo banco: a-z, números, `_` e `.`). */
  bucket: string;
  /** Requisições permitidas por janela. */
  limit: number;
  /** Tamanho da janela em segundos (1..86400 no banco). */
  windowSeconds: number;
}

export const RATE_LIMIT_POLICIES = {
  /** Credential stuffing / força bruta em senha. 10 tentativas a cada 5 min. */
  passwordLogin: { bucket: "auth.login", limit: 10, windowSeconds: 300 },
  /** Criação de conta: 5 por hora por sujeito. */
  signup: { bucket: "auth.signup", limit: 5, windowSeconds: 3600 },
  /** Reenvio de confirmação: 5 por hora (protege o provedor de e-mail). */
  confirmationResend: { bucket: "auth.confirm_resend", limit: 5, windowSeconds: 3600 },
  /** Recuperação de senha: 5 por 15 min (evita bombardeio de e-mail). */
  passwordRecovery: { bucket: "auth.recovery", limit: 5, windowSeconds: 900 },
  /** Criação de reservas: 10 por 10 min por cliente/IP. */
  bookingCreate: { bucket: "booking.create", limit: 10, windowSeconds: 600 },
  /** Curtir/salvar/seguir/silenciar/bloquear: 60 toggles por minuto por conta/IP. */
  socialToggle: { bucket: "social.toggle", limit: 60, windowSeconds: 60 },
  /** Comentários e remoção própria: 15 por 5 min por conta/IP. */
  socialComment: { bucket: "social.comment", limit: 15, windowSeconds: 300 },
  /** Denúncias: 10 por 15 min por conta/IP (anti-spam na fila de moderação). */
  socialReport: { bucket: "social.report", limit: 10, windowSeconds: 900 },
  /** Criação/status de publicações e rascunhos: 12 por 15 min por conta/IP. */
  socialPost: { bucket: "social.post", limit: 12, windowSeconds: 900 },
  /** Upload/remoção de mídia social (OCR + sharp + Storage): 15 por 15 min por conta/IP. */
  socialMedia: { bucket: "social.media", limit: 15, windowSeconds: 900 },
  /** Encerramento de conta ou estabelecimento (LGPD): 3 tentativas por 15 min. */
  accountDeletion: { bucket: "account.delete", limit: 3, windowSeconds: 900 },
} as const satisfies Record<string, RateLimitPolicy>;

export const RATE_LIMIT_BUCKET_PATTERN = /^[a-z][a-z0-9_.]{1,63}$/;

/**
 * Cabeçalhos confiáveis, em ordem de precedência.
 *
 * `x-nf-client-connection-ip` é gravado pela Netlify e não é controlável pelo
 * cliente. `x-forwarded-for` só é usado depois dele, e o primeiro item é o
 * cliente original em proxies que anexam. Nunca confiamos em `x-real-ip`
 * sozinho quando há outro valor disponível.
 */
const ADDRESS_HEADERS = [
  "x-nf-client-connection-ip",
  "cf-connecting-ip",
  "x-forwarded-for",
  "x-real-ip",
] as const;

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6_PATTERN = /^[0-9a-f:]+$/i;

export function isIpLike(value: string): boolean {
  const trimmed = value.trim();
  const ipv4 = IPV4_PATTERN.exec(trimmed);
  if (ipv4) {
    return ipv4.slice(1).every((part) => Number(part) >= 0 && Number(part) <= 255);
  }
  // IPv6 "cheio" o suficiente para ser um endereço e não um texto qualquer:
  // exige formato hexadecimal com ao menos um grupo duplo (":") e borda válida.
  if (trimmed.length > 45 || !IPV6_PATTERN.test(trimmed)) return false;
  const groups = trimmed.split(":");
  if (groups.length < 3) return false;
  if (groups.some((group) => group.length > 4)) return false;
  return groups.some((group) => group !== "") || trimmed.startsWith("::");
}

/**
 * Extrai o endereço do cliente de um leitor de cabeçalhos. Retorna `null`
 * quando nenhum valor plausível existe — nunca inventa identidade.
 */
export function clientAddress(source: { get(name: string): string | null }): string | null {
  for (const name of ADDRESS_HEADERS) {
    const raw = source.get(name);
    if (!raw) continue;
    const candidate = raw.split(",")[0]?.trim() ?? "";
    if (candidate && isIpLike(candidate)) {
      // Normaliza IPv6 em minúsculas para não duplicar sujeitos.
      return candidate.toLowerCase();
    }
  }
  return null;
}

/**
 * Monta o sujeito do contador. Combinar IP e identificador protege os dois
 * lados: um atacante com muitos IPs ainda bate no limite por e-mail, e um
 * atacante com muitos e-mails ainda bate no limite por IP.
 *
 * Retorna `null` quando não há nenhum dos dois (aí não há o que limitar sem
 * punir todo mundo).
 */
export function rateLimitSubject(input: {
  address: string | null;
  identifier?: string | null;
}): string | null {
  const address = input.address?.trim().toLowerCase() || null;
  const identifier = input.identifier?.trim().toLowerCase() || null;
  if (!address && !identifier) return null;
  return `ip=${address ?? "-"}|id=${identifier ?? "-"}`;
}

/** Mensagem única para não diferenciar conta existente de conta bloqueada. */
export const RATE_LIMITED_MESSAGE =
  "Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente novamente.";

export function retryAfterMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Muitas tentativas em pouco tempo. Tente novamente em ${minutes} min.`;
}
