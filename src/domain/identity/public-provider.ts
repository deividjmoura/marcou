/**
 * Projeção pública do profissional para visitantes (`/p/[slug]`).
 *
 * Allowlist explícita: nunca inclui `owner_id`, telefone, e-mail ou outros
 * dados privados de conta. O papel profissional continua derivado só de
 * `providers.owner_id` no servidor; esta projeção é somente leitura pública.
 */

/** Colunas permitidas na leitura pública de `providers` (PostgREST select). */
export const PUBLIC_PROVIDER_SELECT =
  "id, slug, display_name, description, timezone, is_published, booking_hold_minutes, avatar_path, cover_path" as const;

export type PublicProviderProjection = {
  id: string;
  slug: string;
  displayName: string;
  description: string | null;
  timezone: string;
  isPublished: boolean;
  bookingHoldMinutes: number;
  avatarPath: string | null;
  avatarUrl: string | null;
  coverPath: string | null;
  coverUrl: string | null;
};

/**
 * Monta a projeção pública a partir de uma linha (já filtrada por select).
 * Campos fora da allowlist são ignorados mesmo se presentes no objeto.
 */
export function toPublicProviderProjection(
  row: Record<string, unknown>,
  avatarUrl: string | null = null,
  coverUrl: string | null = null,
): PublicProviderProjection {
  return {
    id: String(row.id ?? ""),
    slug: String(row.slug ?? ""),
    displayName: String(row.display_name ?? ""),
    description:
      row.description == null || row.description === ""
        ? null
        : String(row.description),
    timezone: String(row.timezone ?? "America/Sao_Paulo"),
    isPublished: Boolean(row.is_published),
    bookingHoldMinutes: Number(row.booking_hold_minutes ?? 30),
    avatarPath:
      row.avatar_path == null || row.avatar_path === ""
        ? null
        : String(row.avatar_path),
    avatarUrl,
    coverPath:
      row.cover_path == null || row.cover_path === ""
        ? null
        : String(row.cover_path),
    coverUrl,
  };
}

/** Garante que a projeção não carrega chaves privadas conhecidas. */
export function assertNoPrivateProviderFields(
  projection: PublicProviderProjection,
): void {
  const record = projection as unknown as Record<string, unknown>;
  for (const key of ["owner_id", "ownerId", "phone", "email"] as const) {
    if (key in record && record[key] != null) {
      throw new Error(`public_provider_leaked_private_field:${key}`);
    }
  }
}
