import { describe, expect, it } from "vitest";
import {
  evaluateSocialBackend,
  readSocialBackendEnvironment,
} from "@/lib/social/backend-gate";

describe("evaluateSocialBackend", () => {
  it("só habilita com flag explícita true", () => {
    expect(evaluateSocialBackend({ backendFlag: "true" })).toEqual({
      enabled: true,
      reason: "flag_on",
    });
  });

  it("falha fechado para ausente, false ou valores estranhos", () => {
    for (const backendFlag of [undefined, "", "false", "1", "TRUE", "yes"]) {
      expect(evaluateSocialBackend({ backendFlag }).enabled).toBe(false);
    }
  });
});

describe("readSocialBackendEnvironment", () => {
  it("lê MARCOU_SOCIAL_BACKEND_ENABLED", () => {
    expect(
      readSocialBackendEnvironment({ MARCOU_SOCIAL_BACKEND_ENABLED: "true" }),
    ).toEqual({ backendFlag: "true" });
  });
});
