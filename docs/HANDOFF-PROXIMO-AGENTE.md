# Handoff — o que falta e como executar (próximo agente com conectores)

> **BLOQUEIO DE AMBIENTE:** `peornypgltuueubmsucm` (`sa-east-1`) é PRODUÇÃO, confirmado pelo responsável em 04/12/2026. Não executar nela migrations, SQL de escrita ou testes persistentes sem autorização explícita. Staging separado ainda não identificado. Leia `docs/AMBIENTES-SUPABASE.md` antes de qualquer operação remota.

> **Para quem assume:** este documento é autossuficiente. Leia esta página,
> depois `docs/FECHAMENTO-AGENTES.md` §11 (estado medido) e só então mexa em
> qualquer coisa.
>
> **Ponto de partida:** `main` com as PRs #181 (hardening G1/G3/G4/G6) e #182
> (G12/G2/G11/G9/G10/G5) integradas e a tag **`v0.1.0`** criada em 29/11/2026.
>
> **O que já está pronto no código:** rate limiting (fail-open), auditoria de
> isolamento, logs estruturados, cobertura com pisos, testes DOM, lockfile +
> `npm ci`, índice de documentação, runbook de staging e rascunho de release.
>
> **O que não foi feito de propósito:** nada foi aplicado em Supabase, Netlify,
> produção, secrets ou permissões. As migrations 26 e 27 existem apenas no
> repositório. Até serem aplicadas, a proteção contra abuso fica **desligada**
> em qualquer ambiente (o código segue funcionando e loga
> `rate_limit_unavailable`).

---

## 0. Leia antes de agir (guardrails não negociáveis)

1. **Nada em produção sem aprovação registrada do responsável.** Isso inclui:
   deploy, migrations, alteração de dados/políticas do Supabase, secrets, OAuth,
   SMTP, configuração da Netlify, proteção de branch e permissões do GitHub.
2. **Nunca** cole segredo em chat, PR, log ou commit. Use os conectores/secret
   stores. Se um valor vazar, rotacione no provedor e registre o incidente.
3. **Não desative teste, não baixe piso de cobertura, não use
   `continue-on-error`** para "deixar o CI verde". Se um gate falhar, entenda.
4. Migrations **destrutivas** (drop de coluna/tabela com dados, `truncate` em
   tabela de negócio) exigem plano de dados + backup + aprovação específica.
5. Uma PR por assunto, com evidência anexada (saída de comando, SQL, print).
6. `CHANGELOG.md` (`## [Unreleased]`) sempre atualizado — `npm run
   check:changelog` roda na CI.
7. Não crie tag nem GitHub Release sem autorização explícita (a `v0.1.0` já
   existe; a próxima exige a mesma pergunta).
8. Mensagem de commit no padrão do repositório (`feat|fix|test|docs|build(scope): …`)
   explicando o **porquê**, não o "o quê".

### Verificação de sanidade antes de começar (5–10 min, sem rede)

```bash
npm ci --no-audit --no-fund        # lockfile versionado; não use `npm install`
npm run check:changelog
npm run lint                       # esperado: 0 erros, 8 avisos pré-existentes
npm run typecheck
npm run audit                      # segredos, guardas de env, gate de PKCE
npm run test:coverage              # 57 arquivos / 513 testes no baseline
npm run test:db                    # 9 harnesses, 27 migrations, PostgreSQL embutido
npm run build
npm run migrations:report -- --last 3
```

Se algum desses falhar **antes** de você mudar algo, pare e reporte: é regressão
de ambiente, não sua.

---

## 1. Fila de trabalho (ordem recomendada)

| # | Item | Precisa de | Autorização | Estado |
| --- | --- | --- | --- | --- |
| P1 | Aplicar migrations 26/27 em **staging** | conector Supabase (ou SQL Editor do responsável) | responsável | pendente |
| P2 | Validar RLS/Storage no staging real | conector Supabase (SQL + Storage) | responsável | pendente |
| P3 | Uptime + alertas (G11) | provedor de monitoramento + Slack/e-mail | responsável (conta/custo) | pendente |
| P4 | Backend E2E + 3 jornadas (G7/D1) | decisão D1 + Docker no runner | responsável (decisão) | bloqueado |
| P5 | Lighthouse + axe reais (G8) | runner com Chrome | responsável (ambiente) | bloqueado |
| P6 | Limite de borda contra abuso (G2) | acesso à CDN/Edge (Netlify/Cloudflare) | responsável | pendente |
| P7 | Storage privado + URLs assinadas | decisão de produto | responsável | pendente |
| P8 | Reorganização física dos docs (G18) | nada | — | opcional |
| P9 | Proteção da `main` + revisão de permissões (D12) | permissões de admin no GitHub | responsável | pendente |

---

### P1 — Aplicar as migrations 26 e 27 em staging (primeiro!)

Roteiro completo: **`docs/RUNBOOK-MIGRATIONS-STAGING.md`** (pré-condições,
verificação, smoke S1–S9, rollback, modelo de evidência). Resumo do que
importa:

- Arquivos: `supabase/migrations/20261129000000_rate_limit_buckets.sql` e
  `20261129000100_harden_legal_rpc_grants.sql`. Digests atuais:
  `d02a36729840` e `476ab9307228` (`npm run migrations:report`).
- Antes: `select version from supabase_migrations.schema_migrations` deve **não**
  conter essas duas versões; `to_regclass('public.rate_limit_buckets')` deve ser
  `null`.
- Aplicar na ordem, preferindo `supabase db push` (registra a versão sozinho).
- Depois, provar: RLS on, **zero policies**, privilégios só de `service_role`,
  funções `security definer` com `search_path` fixo, e **`anon` sem `EXECUTE`**
  nas três RPCs legais (`record_legal_acceptances`,
  `has_current_legal_acceptances`, `get_pending_legal_documents`).
- Smoke: 11º login errado em 5 min barrado; 6º cadastro/h barrado; 6ª
  recuperação/15 min barrada; 11ª reserva/10 min barrada; página pública sem
  bloqueio; `/api/cron` retornando `jobs.rateLimitBuckets`.
- **Aceite:** tabela §7 do runbook preenchida e anexada a uma PR/issue; nenhum
  e-mail/IP/telefone nos logs.
- **Se algo falhar:** rollback do §6 do mesmo runbook (cria a tabela? dropa;
  grants? devolve). Não improvise `delete` em dados de negócio.

> Dica: `RATE_LIMIT_HASH_SECRET` é opcional; sem ele a chave do HMAC é a
> service-role. Ao trocar esse segredo, os contadores existentes param de casar
> e a proteção reinicia do zero (esperado).

### P2 — Validar isolamento no staging real

O harness (`scripts/rls-isolation-check.mjs`) roda em PostgreSQL embutido e
**não** cobre PostgREST nem o serviço Storage. No staging, fazer pela API com
dois usuários de teste (A e B) e um anônimo:

1. `anon` lê `providers` publicado; **não** lê prestador não publicado.
2. A não lê/atualiza serviço, disponibilidade, preferências, notificação ou
   aceite de B; A **lê** o catálogo público de B.
3. `booking_counterparty_phone` devolve `null` para terceiro; telefone correto
   para cliente/prestador da reserva.
4. Storage: `anon` não escreve; A não escreve no caminho de B
   (`providers/<id-de-B>/…`); caminho com `..` recusado.
5. `anon` chamando as 3 RPCs legais deve falhar por permissão (não por regra de
   negócio).

**Aceite:** tabela de resultados (fluxo × esperado × obtido) anexada, com
`request_id`/SQL usado. Se algo divergir, **não** ajuste a política no calor do
momento: registre e proponha migration revisada.

### P3 — Uptime e alertas (G11)

Plano pronto em `docs/OBSERVABILIDADE.md` §3 (A1–A8) e runbook no §4.

- Monitorar `GET /api/health` (1–5 min) e `GET /api/health?deep=1` com
  `Authorization: Bearer <HEALTH_CHECK_SECRET>`.
- Alertar em: 2 falhas seguidas de saúde, 5xx > 1% em 5 min, cron sem sucesso
  em 2 janelas, salto de `rate_limit_blocked`, qualquer `rate_limit_unavailable`
  por 10 min, fila de e-mail `dead` > 0, outbox do Calendar envelhecido.
- **Aceite:** um alerta de teste disparado e recebido no canal definido; canal e
  responsável de plantão registrados em `docs/OBSERVABILIDADE.md` §2 (troque os
  itens de checkbox ao provisionar).
- **Custo/segredo:** decisão do responsável; não invente provedor.

### P4 — E2E (G7/D1) — bloqueado por decisão

`docs/ADR-E2E.md` compara (A) Supabase local em container no CI × (B) projeto de
staging. Sem a escolha, **não** adicionar Playwright "no escuro".

Depois da decisão:

1. `npm i -D @playwright/test` + `npx playwright install --with-deps chromium`.
2. `playwright.config.ts` com `webServer` (`next build && next start`) e
   `baseURL` local.
3. Três jornadas (detalhadas no ADR): cadastro→serviços→agenda→publicar;
   reserva multi-serviço→`/reserva/<id>`; confirmação/cancelamento +
   notificações.
4. Job separado no CI, marcado como **obrigatório só após** estabilizar 2
   semanas; nada de `|| true`.
5. **Aceite:** 3 jornadas verdes no CI e link do run anexado; documentar
   flakiness conhecida.

### P5 — Lighthouse + acessibilidade real (G8)

Nada de número estimado. Rodar em máquina/runner com Chrome:

```bash
npx lighthouse https://<preview>/p/<slug-publicado> --only-categories=performance,accessibility,best-practices,seo --preset=desktop --output=json --output-path=./lh-desktop.json
npx lighthouse https://<preview>/p/<slug-publicado> --form-factor=mobile --screenEmulation.mobile --output=json --output-path=./lh-mobile.json
```

- Registrar data, URL, commit e ambiente; anexar LCP/CLS/INP/TBT e score de
  acessibilidade em `docs/QUALITY-AUDIT.md` (novo adendo).
- Acessibilidade manual: teclado (tab dedicado ao widget de reserva), foco
  visível, rótulos, `prefers-reduced-motion`, leitor de tela nas telas
  `/p/<slug>`, `/login`, `/reserva/<id>`, `/painel`.
- **Aceite:** relatórios anexados + lista de achados com issue aberta para cada
  um. Não corrija "no escuro" sem medir de novo.

### P6 — Limite de borda (G2)

O limite de aplicação é por `bucket + hash(IP+identificador)`. Ataque
distribuído exige borda:

- Netlify/Cloudflare: regra por IP em `/login`, `/cadastro`, `/esqueci-senha`
  (POST) e no Server Action de reserva; comece em *log/monitor*, depois bloqueio.
- **Aceite:** regra documentada (limite, janela, ação), teste controlado de
  bloqueio e registro em `docs/OBSERVABILIDADE.md`/`SEGURANCA-ISOLAMENTO.md`.
- Cuidado com NAT/carrier (bloqueio por IP atinge usuários legítimos): prefira
  *challenge* a bloqueio seco.

### P7 — Storage privado + URLs assinadas

Trade-off documentado em `docs/SEGURANCA-ISOLAMENTO.md` §4.2. Envolve: bucket
privado, políticas de leitura por id publicado, `createSignedUrl` no servidor,
ajuste de `next/image`/cache e migração de URLs existentes. Exige decisão de
produto e plano de migração de dados — **não** é uma mudança de 1 commit.

### P8 — Reorganização física dos docs (opcional)

O índice já existe (`docs/README.md`). Mover arquivos quebra links externos
(issues/PRs antigas): só faça com redirects/aliases e um commit dedicado.

### P9 — GitHub (D12)

- Proteção da `main`: exigir PR, `quality` verde, 1 review, sem force-push.
- Revisar permissões de apps/tokens e dependabot (o `SECURITY.md` entra com a
  #181).
- **Aceite:** print/configuração registrada em `docs/PLATFORM.md` + aviso ao
  responsável.

---

## 2. Armadilhas já pagas nesta rodada (leia para não repetir)

1. **`npm run audit` varre `git ls-files`**: arquivo novo *untracked* não é
   verificado e a falha só aparece na CI. Rode `git add` antes ou depois do
   commit.
2. **Gate de PKCE**: qualquer `@supabase/supabase-js` em `src/` sem estar em
   `SERVICE_ROLE_EXCEPTIONS` (com `import "server-only"`, as duas envs e a
   guarda exata) falha. Não amplie a allowlist "só para passar".
3. **`vi.stubEnv("X", "")` não remove a variável** — o código precisa tratar
   string vazia (`?.trim() || default`).
4. **`server-only` não é instalável aqui**: suíte que importa módulo com esse
   import precisa de `vi.mock("server-only", () => ({}))` **e** `vi` importado.
5. **`@vitest/coverage-v8` deve casar com a versão do vitest** (hoje 4.1.12),
   não com a `latest`.
6. **Testes por índice de array** (`returningTimings[3]`) quebram quando entra
   uma etapa nova: use `find((t) => t.step === "…")`.
7. **PostgreSQL embutido**: postmaster órfão ocupa a porta — `ps -eo pid,args |
   grep postgres` e `rm -rf /tmp/marcou-*-pg-data`. Scripts precisam terminar
   `postgres.stop()` no `finally`, nunca `process.exit()` antes.
8. **`write_file` grande pode truncar**: rode `node --check` em `.mjs` e
   `npx tsc --noEmit` depois.
9. **Rate limiting é fail-open por decisão**: se você "consertar" isso para
   fail-closed, precisa de aprovação — derruba login quando o banco oscila.
10. **Cobertura global é ~60% de linhas**: para subir, adicione testes reais
    (rotas, server actions, telas). Nunca baixe o piso.

---

## 3. Como reportar o que você fez

Abra uma PR por item, com este corpo mínimo:

```markdown
## O que mudou
## Por quê (diagnóstico/evidência)
## Como validei (comandos + saída resumida)
## Riscos e limites
## Autorização (quem aprovou o quê e quando)
```

E responda no corpo da PR ou em `docs/FECHAMENTO-AGENTES.md` §11 com a tabela de
estados: **Concluído**, **Implementado, não validado**, **Parcial**,
**Bloqueado**, **Não iniciado**. Não declare item concluído só porque o CI
passou: CI prova que o código compila e os testes passam, não que a migration
foi aplicada no ambiente real.

## 4. Onde está a verdade

| Assunto | Documento |
| --- | --- |
| Estado do fechamento e decisões | `docs/FECHAMENTO-AGENTES.md` (§11 = rodada de 29/11) |
| RLS, isolamento e riscos | `docs/SEGURANCA-ISOLAMENTO.md` |
| Logs, saúde, alertas, runbook | `docs/OBSERVABILIDADE.md` |
| Aplicar migrations em staging | `docs/RUNBOOK-MIGRATIONS-STAGING.md` |
| Teste real de produção | `docs/TESTE-REAL-PRODUCAO.md` |
| Medições de qualidade | `docs/QUALITY-AUDIT.md` |
| Estratégia E2E (D1) | `docs/ADR-E2E.md` |
| CI, ambientes, variáveis | `docs/PLATFORM.md` |
| Índice geral | `docs/README.md` |
| Contrato de reservas | `docs/CONTRATO-DOMINIO-AGENDAMENTOS.md` |
| Notas da release `v0.1.0` | `docs/RELEASE-NOTES-2026-11-29.md` |


## Atualização de handoff — 2026-12-04

### P1 — Reconciliação do histórico (BLOQUEADO)

Não aplicar migrations 26–29. O projeto de PRODUÇÃO consultado tem cinco entradas remotas, enquanto a main contém 29 arquivos. Uma entrada antiga de hardening (`20261116030651 / 20261116030700_harden_security_definer_grants`) não tem arquivo correspondente; o arquivo atual `20261123133000_harden_security_definer_grants.sql` é diferente. A migration `20261116035000_fix_booking_idempotency_authorization.sql` não consta do histórico e a função remota continua sem validação de propriedade/evento no replay. Aguardar recuperação da migration histórica e reconciliação integral.

### P2 — Validação local e schema (PARCIAL / BLOQUEADO)

Foram confirmadas oito tabelas de aplicação em `public`, RLS habilitado nessas tabelas, nenhum bucket de Storage, ausência das tabelas/RPCs legais, rate limit e social. Funções SECURITY DEFINER consultadas ainda usam `search_path=public`. O clone do repositório falhou por DNS; não executar como se `npm ci`, hashes ou `test:db` tivessem passado.

**Parecer atual: NO-GO.** Nenhuma migration aplicada; nenhuma alteração em produção. Ver [AUDITORIA-PRODUCAO-RECONCILIACAO-2026-12-04.md](AUDITORIA-PRODUCAO-RECONCILIACAO-2026-12-04.md) para a matriz completa e plano de desbloqueio.


## Correção de ambiente — 2026-12-04

A ref `peornypgltuueubmsucm` é **PRODUÇÃO**, não staging. A auditoria realizada nessa ref foi read-only; nenhuma migration ou escrita foi aplicada. Não há ref de staging confirmada. O histórico de migrations e a autorização de replay de reservas continuam bloqueando qualquer rollout (NO-GO). Fonte canônica: `docs/AMBIENTES-SUPABASE.md`; relatório: `docs/AUDITORIA-PRODUCAO-RECONCILIACAO-2026-12-04.md`.
