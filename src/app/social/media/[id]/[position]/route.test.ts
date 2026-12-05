import { beforeEach, describe, expect, it, vi } from "vitest";

const configured = vi.hoisted(() => vi.fn());
const resolver = vi.hoisted(() => vi.fn());
vi.mock("@/lib/env", () => ({ isSupabaseConfigured: configured }));
vi.mock("@/server/social", () => ({ getPublicPostMediaUrl: resolver }));

import { GET } from "./route";

const request = new Request("https://example.test/social/media/test/0");

beforeEach(() => {
  configured.mockReset().mockReturnValue(true);
  resolver.mockReset();
});

describe("public post media route", () => {
  it("redirects only after published/inspection resolver approves", async () => {
    resolver.mockResolvedValue(
      "https://example.test/storage/v1/object/public/service-images/inspected.webp",
    );
    const response = await GET(request, {
      params: Promise.resolve({ id: "post", position: "0" }),
    });
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("inspected.webp");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 404 for withheld/hidden/missing media or missing env", async () => {
    resolver.mockResolvedValue(null);
    expect(
      (await GET(request, { params: Promise.resolve({ id: "post", position: "1" }) })).status,
    ).toBe(404);
    configured.mockReturnValue(false);
    expect(
      (await GET(request, { params: Promise.resolve({ id: "post", position: "0" }) })).status,
    ).toBe(404);
  });

  it.each(["4", "-1", "01", "../0"])(
    "rejects position %s without privileged lookup",
    async (position) => {
      expect(
        (await GET(request, { params: Promise.resolve({ id: "post", position }) })).status,
      ).toBe(404);
      expect(resolver).not.toHaveBeenCalled();
    },
  );
});
