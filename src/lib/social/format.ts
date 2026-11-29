/**
 * Formatação de apresentação (pt-BR), sem dependência de `Intl` do navegador e
 * determinística para testes: tudo recebe o "agora" como parâmetro.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const MONTHS = [
  "jan.",
  "fev.",
  "mar.",
  "abr.",
  "mai.",
  "jun.",
  "jul.",
  "ago.",
  "set.",
  "out.",
  "nov.",
  "dez.",
];

/** "agora", "há 5 min", "há 3 h", "ontem", "12 de nov.", "12 de nov. de 2025". */
export function relativeTime(iso: string, now: Date): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const diff = now.getTime() - then.getTime();

  if (diff < 0) return "agora";
  if (diff < MINUTE) return "agora";
  if (diff < HOUR) {
    const minutes = Math.floor(diff / MINUTE);
    return `há ${minutes} min`;
  }
  if (diff < DAY) {
    const hours = Math.floor(diff / HOUR);
    return `há ${hours} h`;
  }
  if (diff < 2 * DAY) return "ontem";
  if (diff < 7 * DAY) {
    const days = Math.floor(diff / DAY);
    return `há ${days} dias`;
  }

  const monthLabel = MONTHS[then.getUTCMonth()];
  const sameYear = then.getUTCFullYear() === now.getUTCFullYear();
  return sameYear
    ? `${then.getUTCDate()} de ${monthLabel}`
    : `${then.getUTCDate()} de ${monthLabel} de ${then.getUTCFullYear()}`;
}

/** Data longa para a página da publicação: "29 de novembro de 2026, 09:40". */
export function longDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const months = [
    "janeiro",
    "fevereiro",
    "março",
    "abril",
    "maio",
    "junho",
    "julho",
    "agosto",
    "setembro",
    "outubro",
    "novembro",
    "dezembro",
  ];
  const day = date.getUTCDate();
  const month = months[date.getUTCMonth()];
  const year = date.getUTCFullYear();
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${day} de ${month} de ${year}, ${hours}:${minutes}`;
}

/** Centavos em reais; valores ausentes não viram "R$ 0". */
export function formatPrice(cents: number | null | undefined): string | null {
  if (cents == null || !Number.isFinite(cents) || cents <= 0) return null;
  const value = cents / 100;
  const [whole, decimals] = value.toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `R$ ${grouped},${decimals}`;
}

/** 45 → "45 min"; 90 → "1 h 30"; 120 → "2 h". */
export function formatDuration(minutes: number | null | undefined): string | null {
  if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) return null;
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${rest} min`;
  if (rest === 0) return `${hours} h`;
  return `${hours} h ${rest}`;
}

/** Iniciais para avatar textual (nunca usa e-mail nem telefone). */
export function initials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Números compactos na interface: 1200 → "1,2 mil". */
export function compactCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value < 1000) return String(Math.round(value));
  const thousands = value / 1000;
  const rounded = thousands >= 10 ? Math.round(thousands) : Math.round(thousands * 10) / 10;
  return `${String(rounded).replace(".", ",")} mil`;
}
