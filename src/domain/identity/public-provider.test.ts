import { describe, expect, it } from "vitest";
import {
  assertNoPrivateProviderFields,
  toPublicProviderProjection,
} from "./public-provider";

describe("toPublicProviderProjection", () => {
  it("mapeia apenas campos públicos sem owner_id", () => {
    const projection = toPublicProviderProjection(
      {
        id: "11111111-1111-1111-1111-111111111111",
        slug: "studio-ana",
        display_name: "Studio Ana",
        description: "Cortes e coloração",
        timezone: "America/Sao_Paulo",
        is_published: true,
        booking_hold_minutes: 20,
        avatar_path: "avatars/ana.png",
        cover_path: "covers/ana.png",
        owner_id: "should-not-appear",
        created_at: "2026-01-01T00:00:00Z",
      },
      "https://cdn.example/ana.png",
      "https://cdn.example/ana-cover.png",
    );

    expect(projection).toEqual({
      id: "11111111-1111-1111-1111-111111111111",
      slug: "studio-ana",
      displayName: "Studio Ana",
      description: "Cortes e coloração",
      timezone: "America/Sao_Paulo",
      isPublished: true,
      bookingHoldMinutes: 20,
      avatarPath: "avatars/ana.png",
      avatarUrl: "https://cdn.example/ana.png",
      coverPath: "covers/ana.png",
      coverUrl: "https://cdn.example/ana-cover.png",
    });
    expect(projection).not.toHaveProperty("owner_id");
    expect(projection).not.toHaveProperty("ownerId");
    assertNoPrivateProviderFields(projection);
  });

  it("tolera description, avatar e capa ausentes", () => {
    const projection = toPublicProviderProjection({
      id: "22222222-2222-2222-2222-222222222222",
      slug: "barber",
      display_name: "Barber",
      description: null,
      timezone: "America/Manaus",
      is_published: false,
      booking_hold_minutes: 30,
      avatar_path: null,
      cover_path: null,
    });

    expect(projection.description).toBeNull();
    expect(projection.avatarPath).toBeNull();
    expect(projection.avatarUrl).toBeNull();
    expect(projection.coverPath).toBeNull();
    expect(projection.coverUrl).toBeNull();
    expect(projection.isPublished).toBe(false);
  });
});
