import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { GET } from "./route";

const ENV_KEYS = [
  "MARCOU_DEMO_FEED_ENABLED",
  "MARCOU_DEMO_FEED_LOCAL",
  "CONTEXT",
  "PULL_REQUEST",
  "NODE_ENV",
] as const;

/** `env.NODE_ENV` é readonly nos tipos do Node; o teste precisa mutá-lo. */
const env = process.env as Record<string, string | undefined>;

let saved: Record<string, string | undefined> = {};

function request(file: string) {
  return GET(new Request(`https://marcoou.test/social/demo-media/${file}`), {
    params: Promise.resolve({ file }),
  });
}

beforeEach(() => {
  saved = {};
  for (const key of ENV_KEYS) saved[key] = env[key];
  env.MARCOU_DEMO_FEED_ENABLED = "true";
  env.MARCOU_DEMO_FEED_LOCAL = "true";
  env.NODE_ENV = "development";
  delete env.CONTEXT;
  delete env.PULL_REQUEST;
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved[key];
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
});

describe("social/demo-media route", () => {
  it("serve uma imagem permitida com cache e nosniff", async () => {
    const response = await request("barber-corte.jpg");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toContain("max-age=3600");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(bytes.byteLength).toBeGreaterThan(1000);
    // Assinatura JPEG: garante que o arquivo é uma imagem de verdade.
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
  });

  it("recusa nomes fora do padrão (traversal, extensão, path absoluto)", async () => {
    for (const name of ["../feed.json", "..%2Ffeed.json", "script.js", "/etc/passwd", "feed.json"]) {
      const response = await request(name);
      expect(response.status, name).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("responde 404 para arquivo inexistente", async () => {
    const response = await request("inexistente-abc.jpg");
    expect(response.status).toBe(404);
  });

  it("responde 404 com o gate fechado, sem ler disco", async () => {
    delete env.MARCOU_DEMO_FEED_ENABLED;
    const response = await request("barber-corte.jpg");
    expect(response.status).toBe(404);
  });
});
