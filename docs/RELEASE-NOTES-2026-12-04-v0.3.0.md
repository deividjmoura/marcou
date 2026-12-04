# Notas da release `v0.3.0` — 04/12/2026

**Publicada por autorização explícita do responsável** nesta sessão, após o
merge da PR [#195](https://github.com/deividjmoura/marcou/pull/195) com o
gate `quality` verde. Nenhum deploy manual foi executado, **nenhuma migration
foi aplicada** em Supabase remoto, staging ou produção, e nenhuma
configuração de Netlify, secrets ou permissões foi alterada.

## Destaques

1. **Schema de engajamento do Marcou Social (Issue #90)** — migration
   aditiva `20261204100000_social_engagement_schema.sql` com
   `social_follows`, `social_reactions`, `social_saves` e `social_comments`
   (RLS por `auth.uid()`, sem política para `anon`), contadores transacionais
   `like_count`/`comment_count` em `social_posts` mantidos por trigger,
   RPCs idempotentes de toggle/comentário, RPC pública de comentários com
   projeção mínima e reconciliação exclusiva de `service_role`. Exclusão de
   comentário é lógica e auditável. Contrato e rollback:
   `docs/SCHEMA-ENGAJAMENTO-SOCIAL.md`. **A UI não muda nesta release** — o
   feed demo permanece idêntico; as RPCs começam a ser consumidas nas
   entregas #92/#93/#94/#95.
2. **Correção de regressão de datas nos testes** — `availability.test.ts`
   passou a congelar o relógio e os harnesses `db-check`,
   `booking-concurrency` e `social-foundation-check` passaram a derivar as
   datas da terça seguinte à execução. As datas fixas de 2026-12-01..29
   venceram em 04/12/2026 e derrubavam a suíte de disponibilidade e três
   harnesses com `slot_in_the_past`, deixando o gate `quality` vermelho para
   qualquer PR.

## Impacto técnico

- `package.json`/`package-lock.json` passam a `0.3.0` (SemVer **minor**: nova
  funcionalidade aditiva, sem quebra de contrato e sem mudança de
  comportamento perceptível ao usuário).
- Inventário de migrations sobe de 28 para **29** (`docs/TESTE-REAL-PRODUCAO.md`
  §1, entrada 29). Juntas, as migrations 26–29 continuam **não aplicadas** em
  qualquer ambiente real — enquanto isso, rate limiting permanece fail-open
  (log `rate_limit_unavailable`) e a camada social de leitura real permanece
  atrás da flag `MARCOU_SOCIAL_BACKEND_ENABLED` (desligada).

## Validação desta release

- `npm run test:db`: cadeia completa com **10 harnesses, 100% verde**
  (db-check 141/0, social-foundation 70/0, engagement 52/0, identity 32/0,
  discovery 40/0, booking-concurrency 25/0, calendar 119/0, matriz de
  privilégios conforme o contrato, rls-isolation 81/81, rate-limit 30/30).
- Suíte Vitest: 69 arquivos / 589 testes, todos passando; cobertura acima dos
  pisos de `vitest.config.ts`.
- `lint` 0 erros, `typecheck` 0 erros, `audit` 0 falhas, `build` com sucesso,
  `check:changelog` ok. CI `quality` verde na PR #195 (run 47259732878).

## Checklist pós-publicação (responsável)

- [ ] Aplicar as migrations 26–29 em **staging** (runbook:
      `docs/RUNBOOK-MIGRATIONS-STAGING.md`; roteiro geral:
      `docs/TESTE-REAL-PRODUCAO.md`).
- [ ] Validar RLS/Storage no staging real com dois usuários de teste
      (`docs/HANDOFF-PROXIMO-AGENTE.md` §P2, estendido às tabelas sociais).
- [ ] Decidir ativação de `MARCOU_SOCIAL_BACKEND_ENABLED` em staging após a
      leitura real ser integrada pela Frente B (#92/#94).
- [ ] Opcional: definir `RATE_LIMIT_HASH_SECRET` (sem ele, a chave do HMAC é
      a service-role; trocar o segredo reinicia os contadores).

## Limitações conhecidas

- Nenhuma migration desta release foi executada em ambiente real; a proteção
  contra abuso continua desligada até as 26/27 serem aplicadas.
- Bloqueio direcional entre contas (#103) e rate limiting de engajamento
  (#104) ainda não estão conectados às RPCs sociais — pontos de encaixe
  documentados em `docs/SCHEMA-ENGAJAMENTO-SOCIAL.md` §4.
