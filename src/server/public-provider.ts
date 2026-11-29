import { createClient } from "@/lib/supabase/server";
import {
  PUBLIC_PROVIDER_SELECT,
  toPublicProviderProjection,
  type PublicProviderProjection,
} from "@/domain/identity/public-provider";

/**
 * Leitura pública do profissional para visitantes (`/p/[slug]`).
 * Select explícito + mapper de allowlist — sem `owner_id` na projeção.
 * RLS continua limitando linhas não publicadas a quem não é o dono.
 */
export async function getPublicProvider(
  slug: string,
): Promise<PublicProviderProjection | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("providers")
    .select(PUBLIC_PROVIDER_SELECT)
    .eq("slug", slug)
    .maybeSingle();

  if (error || !data) return null;

  const avatarPath =
    data.avatar_path == null || data.avatar_path === ""
      ? null
      : String(data.avatar_path);
  const avatarUrl = avatarPath
    ? supabase.storage.from("service-images").getPublicUrl(avatarPath).data
        .publicUrl
    : null;

  return toPublicProviderProjection(
    data as unknown as Record<string, unknown>,
    avatarUrl,
  );
}
