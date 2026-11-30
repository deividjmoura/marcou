/**
 * Gate do backend real do Marcou Social.
 *
 * Independente do gate de demonstração (`demo-gate.ts`). Fail-closed:
 * a leitura em Supabase só acontece quando a flag está explicitamente `true`.
 * Hostname, headers ou query string não influenciam.
 *
 * Com a flag desligada, `src/server/social.ts` mantém o comportamento atual
 * (demo gated / "em preparação") sem tocar no banco.
 */
export interface SocialBackendEnvironment {
  backendFlag?: string | undefined;
}

export interface SocialBackendDecision {
  enabled: boolean;
  reason: "flag_on" | "flag_ausente";
}

export function evaluateSocialBackend(
  env: SocialBackendEnvironment,
): SocialBackendDecision {
  if (env.backendFlag === "true") {
    return { enabled: true, reason: "flag_on" };
  }
  return { enabled: false, reason: "flag_ausente" };
}

export function readSocialBackendEnvironment(
  source: Record<string, string | undefined> = process.env,
): SocialBackendEnvironment {
  return {
    backendFlag: source.MARCOU_SOCIAL_BACKEND_ENABLED,
  };
}
