import type { NextConfig } from "next";
import { PRIVATE_NO_STORE_HEADER, PRIVATE_ROUTE_PREFIXES } from "./src/lib/cache-policy";
import { getSecurityHeaders } from "./src/lib/security-headers";
const PRIVATE_CACHE_HEADERS = [
  { key: "Cache-Control", value: PRIVATE_NO_STORE_HEADER },
  { key: "Pragma", value: "no-cache" },
  { key: "Expires", value: "0" },
];
const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: { serverActions: { bodySizeLimit: "21mb" } },
  serverExternalPackages: ["tesseract.js", "tesseract.js-core", "sharp"],
  // Apenas o servidor de desenvolvimento usa esta lista: o preview do ambiente
  // roda o Next atrás de um proxy (host `*.e2b.app`) e, sem isso, os assets do
  // cliente são bloqueados por cross-origin. Não afeta produção.
  allowedDevOrigins: ["*.e2b.app", "localhost", "127.0.0.1"],
  // As fixtures da demonstração social são lidas do disco em tempo de execução
  // (nunca importadas pelo bundle). O tracing garante que elas existam na função
  // do Deploy Preview; com o gate fechado a rota responde 404 e nada é servido.
  outputFileTracingIncludes: {
    "/social/**": ["./fixtures/social-demo/**", "./node_modules/@tesseract.js-data/**", "./node_modules/tesseract.js/**", "./node_modules/tesseract.js-core/**"],
  },
  async headers() {
    const security = [{ source: "/:path*", headers: getSecurityHeaders() }];
    const privateCache = PRIVATE_ROUTE_PREFIXES.flatMap((prefix) => [
      { source: prefix, headers: PRIVATE_CACHE_HEADERS },
      { source: `${prefix}/:path*`, headers: PRIVATE_CACHE_HEADERS },
    ]);
    return [...security, ...privateCache];
  },
};
export default nextConfig;
