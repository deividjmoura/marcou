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
  // Netlify expõe CONTEXT e DEPLOY_PRIME_URL apenas durante o build (não como
  // variáveis de runtime das Functions). Capturamos esses metadados públicos
  // para que trustedAppOrigin() resolva a origem exata de Deploy Previews sem
  // depender de Host/X-Forwarded-Host.
  env: {
    MARCOU_AUTH_DEPLOY_CONTEXT: process.env.CONTEXT ?? "",
    MARCOU_AUTH_DEPLOY_PRIME_URL: process.env.DEPLOY_PRIME_URL ?? "",
  },
  // Apenas o servidor de desenvolvimento usa esta lista: o preview do ambiente
  // roda o Next atrás de um proxy (host `*.e2b.app`) e, sem isso, os assets do
  // cliente são bloqueados por cross-origin. Não afeta produção.
  allowedDevOrigins: ["*.e2b.app", "localhost", "127.0.0.1"],
  // As fixtures da demonstração social e o modelo local do Tesseract são lidos
  // do disco em tempo de execução (nunca via CDN externo).
  outputFileTracingIncludes: {
    "/social/**": [
      "./fixtures/social-demo/**",
      "./node_modules/@tesseract.js-data/**",
      "./node_modules/tesseract.js/**",
      "./node_modules/tesseract.js-core/**",
    ],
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
