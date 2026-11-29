import {afterEach,describe,expect,it,vi} from "vitest";
import {getPublicSiteUrl,isPublicIndexingAllowed} from "./site-url";
afterEach(()=>{vi.unstubAllEnvs();});
describe("site-url",()=>{
it("normalizes configured HTTPS origin",()=>{vi.stubEnv("NEXT_PUBLIC_SITE_URL","https://example.com/path");vi.stubEnv("NODE_ENV","production");expect(getPublicSiteUrl()).toBe("https://example.com");});
it("rejects credentials and insecure production origin",()=>{vi.stubEnv("NEXT_PUBLIC_SITE_URL","https://user:pass@example.com");vi.stubEnv("NODE_ENV","production");expect(getPublicSiteUrl()).toBe("https://marcoou.netlify.app");});
it("uses localhost only outside production",()=>{vi.stubEnv("NEXT_PUBLIC_SITE_URL","");vi.stubEnv("NODE_ENV","development");expect(getPublicSiteUrl()).toBe("http://localhost:3000");});
it("blocks indexing in previews",()=>{vi.stubEnv("NODE_ENV","production");vi.stubEnv("CONTEXT","deploy-preview");expect(isPublicIndexingAllowed()).toBe(false);vi.stubEnv("CONTEXT","production");expect(isPublicIndexingAllowed()).toBe(true);});
});
