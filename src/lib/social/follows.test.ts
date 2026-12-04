import { describe, expect, it } from "vitest";

import {
  FOLLOW_LIST_DEFAULT_LIMIT,
  FOLLOW_LIST_MAX_LIMIT,
  clampFollowListLimit,
  isFollowersCursor,
} from "@/lib/social/follows";

describe("clampFollowListLimit", () => {
  it("mantém limites dentro da janela aceita pelo banco", () => {
    expect(clampFollowListLimit(null)).toBe(FOLLOW_LIST_DEFAULT_LIMIT);
    expect(clampFollowListLimit(undefined)).toBe(FOLLOW_LIST_DEFAULT_LIMIT);
    expect(clampFollowListLimit(Number.NaN)).toBe(FOLLOW_LIST_DEFAULT_LIMIT);
    expect(clampFollowListLimit(0)).toBe(1);
    expect(clampFollowListLimit(-10)).toBe(1);
    expect(clampFollowListLimit(7)).toBe(7);
    expect(clampFollowListLimit(FOLLOW_LIST_MAX_LIMIT + 1)).toBe(
      FOLLOW_LIST_MAX_LIMIT,
    );
  });

  it("trunca valores fracionários para inteiro", () => {
    expect(clampFollowListLimit(3.9)).toBe(3);
  });
});

describe("isFollowersCursor", () => {
  it("aceita o token opaco de 32 hex produzido pelo banco", () => {
    expect(isFollowersCursor("d41d8cd98f00b204e9800998ecf8427e")).toBe(true);
  });

  it("recusa valores vazios, não hex, uuids e tentativas de travessia", () => {
    expect(isFollowersCursor(null)).toBe(false);
    expect(isFollowersCursor(undefined)).toBe(false);
    expect(isFollowersCursor("")).toBe(false);
    expect(isFollowersCursor("cursor-adulterado")).toBe(false);
    expect(isFollowersCursor("123e4567-e89b-4e3d-a456-426614174000")).toBe(false);
    expect(isFollowersCursor("D41D8CD98F00B204E9800998ECF8427E")).toBe(false);
    expect(isFollowersCursor("../../etc/passwd")).toBe(false);
  });
});
