import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const headersMock = vi.fn();

vi.mock("next/headers", () => ({
  headers: () => headersMock(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/site-url", () => ({
  getPublicSiteUrl: () => "https://marcoou.example",
}));

function incoming(values: Record<string, string | null>) {
  return {
    get(name: string) {
      return values[name] ?? null;
    },
  };
}

describe("shareOrigin", () => {
  beforeEach(() => {
    vi.resetModules();
    headersMock.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("usa x-forwarded-host e x-forwarded-proto quando presentes", async () => {
    headersMock.mockResolvedValue(
      incoming({
        "x-forwarded-host": "deploy-preview-1--marcoou.netlify.app",
        "x-forwarded-proto": "https",
        host: "localhost:3000",
      }),
    );
    const { shareOrigin } = await import("./share-url");
    await expect(shareOrigin()).resolves.toBe("https://deploy-preview-1--marcoou.netlify.app");
  });

  it("cai para o header host e aceita porta, sem forçar https em http", async () => {
    headersMock.mockResolvedValue(incoming({ host: "127.0.0.1:3000", "x-forwarded-proto": "http" }));
    const { shareOrigin } = await import("./share-url");
    await expect(shareOrigin()).resolves.toBe("http://127.0.0.1:3000");
  });

  it("ignora host com formato suspeito e usa a origem pública", async () => {
    headersMock.mockResolvedValue(incoming({ host: "evil<script>.example.com" }));
    const { shareOrigin } = await import("./share-url");
    await expect(shareOrigin()).resolves.toBe("https://marcoou.example");
  });

  it("ignora host ausente", async () => {
    headersMock.mockResolvedValue(incoming({}));
    const { shareOrigin } = await import("./share-url");
    await expect(shareOrigin()).resolves.toBe("https://marcoou.example");
  });

  it("cai para a origem pública quando headers() lança fora de um request", async () => {
    headersMock.mockRejectedValue(new Error("fora de request scope"));
    const { shareOrigin } = await import("./share-url");
    await expect(shareOrigin()).resolves.toBe("https://marcoou.example");
  });
});
