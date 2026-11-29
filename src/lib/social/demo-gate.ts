/**
 * Gate da demonstração do feed (Issue #132, `docs/ADR-DEMO-FEED-LOCKS.md`).
 *
 * Regra: **fail-closed**. A demonstração só existe quando todas as condições
 * forem verdadeiras e explícitas. Nada é decidido por hostname, header `Host`,
 * query string ou qualquer valor que o navegador controle.
 *
 * - Netlify Deploy Preview (gate duplo do ADR):
 *   `MARCOU_DEMO_FEED_ENABLED=true` + `CONTEXT=deploy-preview` + `PULL_REQUEST=true`.
 * - Desenvolvimento local (extensão documentada): `MARCOU_DEMO_FEED_LOCAL=true`
 *   **e** `NODE_ENV=development`. Nunca vale em produção nem em branch deploy.
 */

export interface DemoFeedEnvironment {
  demoFlag?: string | undefined;
  context?: string | undefined;
  pullRequest?: string | undefined;
  nodeEnv?: string | undefined;
  localFlag?: string | undefined;
}

export interface DemoFeedDecision {
  enabled: boolean;
  mode: "deploy-preview" | "local" | "disabled";
  /** Motivo legível (para log/badge), sem expor valores sensíveis. */
  reason: string;
}

export function evaluateDemoFeed(env: DemoFeedEnvironment): DemoFeedDecision {
  const flagOn = env.demoFlag === "true";

  if (!flagOn) {
    return { enabled: false, mode: "disabled", reason: "flag_ausente" };
  }

  if (env.context === "deploy-preview" && env.pullRequest === "true") {
    return { enabled: true, mode: "deploy-preview", reason: "gate_duplo_ok" };
  }

  if (env.nodeEnv === "development" && env.localFlag === "true") {
    return { enabled: true, mode: "local", reason: "desenvolvimento_local" };
  }

  return { enabled: false, mode: "disabled", reason: "contexto_nao_elegivel" };
}

/** Lê `process.env` e devolve a decisão. Mantido separado para ser testável. */
export function readDemoFeedEnvironment(
  source: Record<string, string | undefined> = process.env,
): DemoFeedEnvironment {
  return {
    demoFlag: source.MARCOU_DEMO_FEED_ENABLED,
    context: source.CONTEXT,
    pullRequest: source.PULL_REQUEST,
    nodeEnv: source.NODE_ENV,
    localFlag: source.MARCOU_DEMO_FEED_LOCAL,
  };
}
