# Notas de release — v0.1.0 (29/11/2026)

> **Status: publicada como `v0.1.0` em 29/11/2026**, por autorização explícita
> do responsável, após o merge das PRs #181 e #182. Este arquivo é a fonte das
> notas do GitHub Release da tag `v0.1.0`.
>
> **Atenção — diferença entre código e banco:** as migrations 26 e 27
> (`rate_limit_buckets` e grants das RPCs legais) **não foram aplicadas** em
> nenhum ambiente Supabase. O código da release é seguro nesse estado: o rate
> limiting é *fail-open* e loga `rate_limit_unavailable` até a migration ser
> aplicada. Aplicar em staging/produção segue
> `docs/RUNBOOK-MIGRATIONS-STAGING.md` e `docs/TESTE-REAL-PRODUCAO.md`, com a
> aprovação do responsável.
>
> Versão anterior: nenhuma (esta é a primeira tag do repositório; `package.json`
> em `0.1.0`). Próxima release sugerida: `v0.2.0`, quando social/Calendar
> entrarem em produção.

---

## Marcou v0.1.0 — baseline de lançamento público

Esta release reúne o endurecimento da superfície pública (PR #181) e o
fechamento das pendências técnicas transversais (PR #182).

### 1. Destaques

**Segurança e abuso**

- **Rate limiting server-side** em login, cadastro, reenvio de confirmação,
  recuperação de senha e criação de reserva. Contador compartilhado no
  PostgreSQL (`public.rate_limit_buckets`), janela fixa atômica, sujeito
  anonimizado por HMAC-SHA256. Nenhum IP, e-mail ou telefone é armazenado.
- **Sem bloquear o produto quando o contador falha**: a decisão é *fail-open*
  com evento `rate_limit_unavailable` — documentado e testado.
- **Auditoria de isolamento entre tenants** automatizada no CI (81 verificações)
  e fechamento de `EXECUTE` para `anon` nas RPCs de aceite legal.
- **Cabeçalhos e política de cache** já endurecidos na #181: CSP em
  `Report-Only`, HSTS apenas em produção, `private, no-store` nas rotas
  sensíveis.

**Qualidade**

- Cobertura de testes medida e **com piso no CI** (linhas 58%, statements 55%,
  funções 52%, branches 45%; medido 60,4/57,8/55,4/46,8).
- Primeiros testes de componente com **DOM real** (`jsdom`): seletor de tema e
  link de WhatsApp da reserva.
- **Build reprodutível**: `package-lock.json` versionado, `npm ci` + cache npm.
- Suíte atual: **57 arquivos / 513 testes** + **9 harnesses** de banco sobre as
  **27 migrations**.

**Operação e documentação**

- Logs estruturados em JSON, com redação de dados sensíveis e eventos estáveis.
- Índice único de documentação (`docs/README.md`), runbook de staging,
  inventário de RLS e plano de alertas.

### 2. Mudanças que o operador percebe

| Situação | Antes | Agora |
| --- | --- | --- |
| 11ª tentativa de senha errada em 5 min | tentativa ia ao Supabase Auth | mensagem de espera com tempo restante |
| 6º cadastro por hora no mesmo IP | seguia | barrado com aviso |
| 6ª recuperação de senha em 15 min | enviava e-mail | barrada com aviso |
| 11ª reserva do mesmo cliente em 10 min | criava reserva | barrada com aviso |
| Página pública `/p/<slug>` e catálogo | abertos | **continuam abertos** (sem limite por bucket) |
| Cron interno | só lembretes | lembretes + poda de contadores (24 h) |

Não há *breaking change* de contrato, schema de negócio ou variável de
ambiente obrigatória. `RATE_LIMIT_HASH_SECRET` é **opcional** (sem ela, usa-se a
service-role key como chave do HMAC).

### 3. Migrations a aplicar (ordem)

| # | Arquivo | Efeito | Reversível |
| --- | --- | --- | --- |
| 26 | `20261129000000_rate_limit_buckets.sql` | cria `rate_limit_buckets`, `consume_rate_limit()`, `prune_rate_limit_buckets()` | sim (`drop`) |
| 27 | `20261129000100_harden_legal_rpc_grants.sql` | `revoke`/`grant` nas 3 RPCs legais | sim (`grant … to anon`) |

```bash
node scripts/migrations-report.mjs --last 3   # confira versão + digest
```

Passo a passo, verificação e rollback: `docs/RUNBOOK-MIGRATIONS-STAGING.md`
(staging) e `docs/TESTE-REAL-PRODUCAO.md` (produção, com aprovação).

**Se o deploy sair antes das migrations:** nada quebra; a proteção fica
desligada e os logs mostram `rate_limit_unavailable` (`reason: rpc_error`).

### 4. Checklist pré-publicação

- [ ] PR #181 (hardening G1/G3/G4/G6) revisada e mergeada.
- [ ] PR #182 (G12/G2/G11/G9/G10/G5) revisada e mergeada.
- [ ] `quality` verde no commit que será tagueado.
- [ ] Migrations 26 e 27 aplicadas em **staging** com evidência anexada
      (`docs/RUNBOOK-MIGRATIONS-STAGING.md` §7).
- [ ] Smoke S1–S9 executado em staging e registrado.
- [ ] Aprovação explícita para aplicar em produção e para publicar a release.
- [ ] Responsável de plantão definido para a primeira hora após o deploy.

### 5. Pós-publicação (primeira hora)

1. `GET /api/health` → 200 e `commit` igual ao SHA tagueado.
2. `GET /api/health?deep=1` → 200 (banco respondendo).
3. `GET /api/cron` com o segredo → 200, `jobs.rateLimitBuckets` numérico.
4. Login legítimo, nova reserva e confirmação por WhatsApp.
5. Logs sem `rate_limit_unavailable` e sem `5xx` inesperado.
6. `select count(*), max(window_start) from public.rate_limit_buckets;` — a
   tabela cresce com o uso e é podada pelo cron.
7. Incidente? `docs/OBSERVABILIDADE.md` §4 (runbook) e §6 (rollback do runbook
   de staging, adaptado à aprovação de produção).

### 6. Limitações conhecidas desta release

- **G11 parcial:** uptime, APM e alertas externos ainda não estão provisionados
  (plano pronto em `docs/OBSERVABILIDADE.md` §3).
- **G7/D1 bloqueado:** sem E2E Playwright até a decisão do backend (A/B).
- **G8 bloqueado:** Core Web Vitals e acessibilidade automatizada ainda não
  medidos com navegador real; nenhum número foi estimado.
- **G18 parcial:** índice criado, arquivos mantidos no lugar para não quebrar
  links.
- **Rate limiting sem camada de borda:** ataques distribuídos por muitos IPs
  exigem limite na CDN/Edge (decisão e acesso do responsável).
- **Bucket de imagens público:** imagens de prestador não publicado são
  acessíveis por URL exata; mitigação e trade-off em
  `docs/SEGURANCA-ISOLAMENTO.md` §4.2.

### 7. Referências

- PRs: #181 (hardening) e #182 (fechamento).
- Runbook de fechamento: `docs/FECHAMENTO-AGENTES.md` §11.
- Segurança/isolamento: `docs/SEGURANCA-ISOLAMENTO.md`.
- Observabilidade: `docs/OBSERVABILIDADE.md`.
- Qualidade e medições: `docs/QUALITY-AUDIT.md` (adendo 29/11).
- Migrations e produção: `docs/TESTE-REAL-PRODUCAO.md`.
