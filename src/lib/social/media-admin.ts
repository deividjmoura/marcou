import "server-only";
import { createServerClient } from "@supabase/ssr";

/** Never accept a client session on the privileged media client. */
export function socialMediaAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("social_media_not_configured");
  return createServerClient(url, key, {
    cookies: { getAll: () => [], setAll: () => undefined },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}
