# Índice da documentação — Marcou

> **G18.** Este é o ponto de entrada da documentação. Os arquivos continuam nos
> mesmos caminhos (nenhum link quebrado); o índice existe para que se encontre
> rápido o documento certo antes de implementar.
>
> Convenções:
> - **Runbook / operação** = passos que alguém executa.
> - **ADR / decisão** = escolha com alternativas, riscos e status.
> - **Contrato** = regra que o código/teste precisa cumprir.
> - **Handoff** = estado de trabalho entre agentes/rodadas (histórico).
> - Documentos de rodada (por exemplo `docs/FECHAMENTO-AGENTES.md`) são a fonte
>   viva do fechamento; não substituem os contratos.
>
> Ao criar um documento novo: adicione-o na seção correta, com uma linha de
> objetivo e o status (vigente, em revisão, histórico).

## Comece por aqui

| Documento | Objetivo |
| --- | --- |
| [`../AGENTS.md`](../AGENTS.md) | Regras para agentes: escopo, releases com autorização, changelog. |
| [`AMBIENTES-SUPABASE.md`](AMBIENTES-SUPABASE.md) | **Obrigatório:** identificação de ambientes Supabase (`peornypgltuueubmsucm` = produção; staging não confirmado) e travas anti-escrita. |
| [`AUDITORIA-PRODUCAO-RECONCILIACAO-2026-12-04.md`](AUDITORIA-PRODUCAO-RECONCILIACAO-2026-12-04.md) | Diagnóstico read-only de produção (5 migrations aplicadas no histórico remoto, drift em `create_booking` e pré-requisitos de reconciliação). |
| [`PADRAO-DE-ESCOPO.md`](PADRAO-DE-ESCOPO.md) | Definition of Ready/Done, guardrails de segurança e priorização. |
| [`ESCOPO-E-ARQUITETURA.md`](ESCOPO-E-ARQUITETURA.md) | Escopo do produto e arquitetura de referência. |
| [`PLATFORM.md`](PLATFORM.md) | CI, ambientes, variáveis, deploy e limites do que está provisionado. |
| [`../CONTRIBUTING.md`](../CONTRIBUTING.md) | Fluxo de contribuição, commits e PRs. |
| [`HANDOFF-PROXIMO-AGENTE.md`](HANDOFF-PROXIMO-AGENTE.md) | **Comece aqui se você está assumindo:** o que falta, quem autoriza, como validar e as armadilhas já pagas. |

## Domínio e produto

| Documento | Objetivo |
| --- | --- |
| [`CONTRATO-DOMINIO-AGENDAMENTOS.md`](CONTRATO-DOMINIO-AGENDAMENTOS.md) | Contrato de domínio das reservas (estados, transições, invariantes). |
| [`MOTOR-RESERVAS.md`](MOTOR-RESERVAS.md) | Motor de reservas: disponibilidade, concorrência, expiração. |
| [`AGENDA-PRESTADOR.md`](AGENDA-PRESTADOR.md) | Agenda e operação do prestador. |
| [`BOOKING-OPS.md`](BOOKING-OPS.md) | Matriz operacional de jobs, políticas e checklist. |
| [`BOOKING-EXPIRATION-SCHEDULER.md`](BOOKING-EXPIRATION-SCHEDULER.md) | Scheduler de expiração (desligado por padrão). |
| [`NOTIFICACOES.md`](NOTIFICACOES.md) | Matriz evento × destinatário × canal e preferências. |
| [`MIDIA-SERVICOS.md`](MIDIA-SERVICOS.md) | Imagens de serviços e avatar: validação, Storage, RLS. |
| [`CALENDAR-INTEGRATION.md`](CALENDAR-INTEGRATION.md) | Integração Google Calendar (feature flag, worker, fencing). |
| [`IDENTITY.md`](IDENTITY.md) | Identidade, sessão, origens confiáveis e recuperação de senha. |
| [`DISCOVERY-TAXONOMY.md`](DISCOVERY-TAXONOMY.md) | Taxonomia de descoberta e áreas de atendimento. |
| [`DESIGN-SYSTEM.md`](DESIGN-SYSTEM.md) | Tokens, componentes e contraste. |
| [`REVISAO-VISUAL-DONO.md`](REVISAO-VISUAL-DONO.md) | Revisão visual pendente do responsável. |

## Segurança

| Documento | Objetivo |
| --- | --- |
| [`SEGURANCA-ISOLAMENTO.md`](SEGURANCA-ISOLAMENTO.md) | **G12:** auditoria de RLS/isolamento entre tenants, contratos e riscos residuais. |
| [`SECURITY-DEFINER-GRANTS.md`](SECURITY-DEFINER-GRANTS.md) | Regras de `SECURITY DEFINER`, `search_path` e grants. |
| [`OBSERVABILIDADE.md`](OBSERVABILIDADE.md) | **G11:** logs estruturados, saúde, alertas recomendados e o que depende do responsável. |

## Qualidade e testes

| Documento | Objetivo |
| --- | --- |
| [`QUALITY-AUDIT.md`](QUALITY-AUDIT.md) | Medições e auditoria de qualidade (snapshot). |
| [`ADR-E2E.md`](ADR-E2E.md) | Estratégia E2E/Playwright e plano de smoke (aguarda `OWNER_DECISION`, D1). |
| [`TESTE-REAL-PRODUCAO.md`](TESTE-REAL-PRODUCAO.md) | Roteiro do teste real em produção (migrations, envs, rollback). |
| [`FECHAMENTO-AGENTES.md`](FECHAMENTO-AGENTES.md) | Runbook e estado do fechamento técnico (G1…G18, D1…D13). |
| [`RUNBOOK-MIGRATIONS-STAGING.md`](RUNBOOK-MIGRATIONS-STAGING.md) | Aplicar as migrations 26/27 em staging: pré-condições, verificação, smoke e rollback. |
| [`../.github/SECURITY.md`](../.github/SECURITY.md) | Como reportar vulnerabilidades. |

## Release

| Documento | Objetivo |
| --- | --- |
| [`RELEASE-NOTES-2026-11-29.md`](RELEASE-NOTES-2026-11-29.md) | Notas da `v0.1.0` (publicada): destaques, migrations, checklist e limitações. |
| [`RELEASE-NOTES-2026-12-04-v0.3.0.md`](RELEASE-NOTES-2026-12-04-v0.3.0.md) | Notas da `v0.3.0` (publicada): schema de engajamento social (#90), correção de datas e checklist pós-publicação. |

## Decisões (ADRs)

| Documento | Tema |
| --- | --- |
| [`ADR-PAGAMENTOS.md`](ADR-PAGAMENTOS.md) | Pix manual (Fase 1) e provedores (Fase 2). |
| [`ADR-EMAIL-PROVEDOR.md`](ADR-EMAIL-PROVEDOR.md) | Provedor de e-mail transacional. |
| [`ADR-E2E.md`](ADR-E2E.md) | Backend de E2E no CI. |
| [`ADR-DEMO-FEED-LOCKS.md`](ADR-DEMO-FEED-LOCKS.md) | Gate duplo da demo do feed. |

## Marcou Social (backlog / arquitetura futura)

| Documento | Objetivo |
| --- | --- |
| [`CONTRATO-DOMINIO-MARCOU-SOCIAL.md`](CONTRATO-DOMINIO-MARCOU-SOCIAL.md) | Contrato de domínio social. |
| [`DECISAO-ARQUITETURA-MARCOU-SOCIAL.md`](DECISAO-ARQUITETURA-MARCOU-SOCIAL.md) | Decisão de arquitetura. |
| [`FUNDACAO-ROLLOUT-SOCIAL.md`](FUNDACAO-ROLLOUT-SOCIAL.md) | Fundação de rollout (flags, RLS). |
| [`REVISAO-ARQUITETURA-SOCIAL.md`](REVISAO-ARQUITETURA-SOCIAL.md) | Revisão crítica da arquitetura. |
| [`ROADMAP-MARCOU-SOCIAL.md`](ROADMAP-MARCOU-SOCIAL.md) | Roadmap por fases. |
| [`PROMPT-AGENTE-MARCOU-SOCIAL.md`](PROMPT-AGENTE-MARCOU-SOCIAL.md) | Briefing para agentes do social. |
| [`SOCIAL-EXPERIENCIA.md`](SOCIAL-EXPERIENCIA.md) | Entrega da experiência navegável (feed, perfil, detalhe, compositor) e o que é demo. |
| [`PROPOSTA-SCHEMA-SOCIAL.md`](PROPOSTA-SCHEMA-SOCIAL.md) | Proposta de schema de publicações/mídia (não aplicada; aguarda decisão). |
| [`SCHEMA-ENGAJAMENTO-SOCIAL.md`](SCHEMA-ENGAJAMENTO-SOCIAL.md) | Schema de engajamento social (#90): follows, reações, comentários, salvos, contadores e RPCs. |
| [`SCHEMA-SEGURANCA-SOCIAL.md`](SCHEMA-SEGURANCA-SOCIAL.md) | Controles de segurança social (#103): bloquear, silenciar, denunciar, enforcement no servidor e privacidade do denunciante. |

## Legal e privacidade

| Documento | Objetivo |
| --- | --- |
| [`legal/README.md`](legal/README.md) | Visão geral dos documentos legais. |
| [`legal/CHECKLIST-PUBLICACAO.md`](legal/CHECKLIST-PUBLICACAO.md) | Checklist de publicação. |
| [`legal/MODELO-VERSIONAMENTO-E-ACEITE.md`](legal/MODELO-VERSIONAMENTO-E-ACEITE.md) | Versionamento e aceite. |

## Handoffs e histórico

| Documento | Objetivo |
| --- | --- |
| [`handoffs/29-calendar.md`](handoffs/29-calendar.md) | Handoff da integração Calendar. |
| [`handoffs/archive/2026-11-27/README.md`](handoffs/archive/2026-11-27/README.md) | Arquivo da rodada de 27/11 (histórico, somente leitura). |

**Organização dos handoffs:** handoffs vigentes ficam em `docs/handoffs/`; quando
a rodada termina, o conteúdo vai para `docs/handoffs/archive/<data>/`. Arquivos
arquivados não são editados — o novo estado entra no documento vigente ou em
`docs/FECHAMENTO-AGENTES.md`.

## Pendências que dependem do responsável

1. Provisionar uptime/alertas externos e APM (`docs/OBSERVABILIDADE.md`).
2. Decidir o backend de E2E (D1) e habilitar o job Playwright
   (`docs/ADR-E2E.md`).
3. Medições reais de Lighthouse, acessibilidade manual e leitor de tela
   (`docs/QUALITY-AUDIT.md`).
4. Aplicar as migrations pendentes no Supabase real e validar o Storage
   (`docs/TESTE-REAL-PRODUCAO.md`).
5. Proteção da branch `main` (D12) e revisão de permissões do GitHub.
