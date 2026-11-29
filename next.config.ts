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
