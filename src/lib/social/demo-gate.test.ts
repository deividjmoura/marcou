import { describe, expect, it } from "vitest";
import { evaluateDemoFeed, readDemoFeedEnvironment } from "@/lib/social/demo-gate";

/**
 * Matriz do ADR (#132): a demonstração é fail-closed. Qualquer combinação que
 * não seja explicitamente elegível fica desligada.
 */
describe("demo-gate", () => {
  it("habilita apenas com o gate duplo do Deploy Preview", () => {
    const decision = evaluateDemoFeed({
      demoFlag: "true",
      context: "deploy-preview",
      pullRequest: "true",
      nodeEnv: "production",
    });
    expect(decision).toEqual({ enabled: true, mode: "deploy-preview", reason: "gate_duplo_ok" });
  });

  it("mantém desligado sem a flag, com qualquer contexto", () => {
    for (const context of [undefined, "production", "deploy-preview", "branch-deploy"]) {
      const decision = evaluateDemoFeed({ context, pullRequest: "true" });
      expect(decision.enabled).toBe(false);
      expect(decision.reason).toBe("flag_ausente");
    }
  });

  it("mantém desligado em produção mesmo com flag ligada", () => {
    const decision = evaluateDemoFeed({
      demoFlag: "true",
      context: "production",
      pullRequest: "false",
      nodeEnv: "production",
      localFlag: "true",
    });
    expect(decision.enabled).toBe(false);
    expect(decision.reason).toBe("contexto_nao_elegivel");
  });

  it("mantém desligado em branch deploy", () => {
    const decision = evaluateDemoFeed({
      demoFlag: "true",
      context: "branch-deploy",
      pullRequest: "false",
      nodeEnv: "production",
    });
    expect(decision.enabled).toBe(false);
  });

  it("exige PULL_REQUEST=true, não qualquer valor", () => {
    const decision = evaluateDemoFeed({
      demoFlag: "true",
      context: "deploy-preview",
      pullRequest: "1",
      nodeEnv: "production",
    });
    expect(decision.enabled).toBe(false);
  });

  it("permite extensão local somente em desenvolvimento", () => {
    expect(
      evaluateDemoFeed({ demoFlag: "true", nodeEnv: "development", localFlag: "true" }),
    ).toEqual({ enabled: true, mode: "local", reason: "desenvolvimento_local" });

    expect(
      evaluateDemoFeed({ demoFlag: "true", nodeEnv: "production", localFlag: "true" }).enabled,
    ).toBe(false);
  });

  it("ignora a extensão local sem a flag principal", () => {
    expect(
      evaluateDemoFeed({ nodeEnv: "development", localFlag: "true" }).enabled,
    ).toBe(false);
  });

  it("lê as variáveis esperadas do ambiente", () => {
    expect(
      readDemoFeedEnvironment({
        MARCOU_DEMO_FEED_ENABLED: "true",
        CONTEXT: "deploy-preview",
        PULL_REQUEST: "true",
        NODE_ENV: "production",
        MARCOU_DEMO_FEED_LOCAL: undefined,
      }),
    ).toEqual({
      demoFlag: "true",
      context: "deploy-preview",
      pullRequest: "true",
      nodeEnv: "production",
      localFlag: undefined,
    });
  });
});
