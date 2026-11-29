import {describe,expect,it} from "vitest";
import {buildContentSecurityPolicy,buildPermissionsPolicy,getSecurityHeaders} from "./security-headers";
describe("security headers",()=>{
it("keeps CSP report-only without unsafe-eval",()=>{const h=getSecurityHeaders(false);expect(h.some(x=>x.key==="Content-Security-Policy-Report-Only")).toBe(true);expect(h.some(x=>x.key==="Content-Security-Policy")).toBe(false);expect(buildContentSecurityPolicy()).not.toContain("unsafe-eval");});
it("allows Supabase and Google endpoints",()=>{const c=buildContentSecurityPolicy();expect(c).toContain("https://*.supabase.co");expect(c).toContain("wss://*.supabase.co");expect(c).toContain("https://www.googleapis.com");});
it("sets clickjacking, MIME and referrer protections",()=>{const m=new Map(getSecurityHeaders(false).map(x=>[x.key,x.value]));expect(m.get("X-Frame-Options")).toBe("DENY");expect(m.get("X-Content-Type-Options")).toBe("nosniff");expect(m.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");});
it("emits HSTS only in production without subdomain preload",()=>{expect(getSecurityHeaders(false).some(x=>x.key==="Strict-Transport-Security")).toBe(false);expect(getSecurityHeaders(true).find(x=>x.key==="Strict-Transport-Security")?.value).toBe("max-age=31536000");});\n it("adds noindex response header to preview deployments",()=>{process.env.CONTEXT="deploy-preview";expect(getSecurityHeaders().find(x=>x.key==="X-Robots-Tag")?.value).toBe("noindex, nofollow");delete process.env.CONTEXT;});
it("disables unused sensitive browser capabilities",()=>{expect(buildPermissionsPolicy()).toContain("camera=()");expect(buildPermissionsPolicy()).toContain("geolocation=()");});
});
