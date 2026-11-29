import "server-only";
import { headers } from "next/headers";
import { getPublicSiteUrl } from "@/lib/site-url";

/**
 * Origem usada nos links de compartilhamento.
 *
 * Em Deploy Preview e produção atrás de proxy, `NEXT_PUBLIC_SITE_URL` pode não
 * refletir o host atual (preview) — e compartilhar `localhost` não serve. Usamos
 * o host da requisição **apenas** depois de validar o formato; qualquer valor
 * estranho cai na origem pública configurada. O host nunca é usado para
 * autorização, só para montar um link.
 */
export async function shareOrigin(): Promise<string> {
  try {
    const incoming = await headers();
    const host = incoming.get("x-forwarded-host") ?? incoming.get("host");
    const proto = incoming.get("x-forwarded-proto") ?? "https";
    if (host && /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{2,5})?$/i.test(host)) {
      const scheme = proto === "http" ? "http" : "https";
      return `${scheme}://${host}`;
    }
  } catch {
    // Fora de um request scope (testes, build): usa a origem configurada.
  }
  return getPublicSiteUrl();
}
