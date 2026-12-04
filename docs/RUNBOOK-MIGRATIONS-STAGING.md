# Runbook — aplicar as migrations 26 e 27 em **staging confirmado**

> **BLOQUEIO CRÍTICO (04/12/2026):** a ref `peornypgltuueubmsucm` é PRODUÇÃO, não staging. Um projeto staging separado ainda não foi identificado/confirmado. Este runbook NÃO pode ser executado contra essa ref. Antes de qualquer uso, o responsável deve informar e confirmar a ref exclusiva de staging. Consulte `docs/AMBIENTES-SUPABASE.md`.

> **Quem executa:** responsável pelo projeto (dono do Supabase). Nenhum agente
> executa este roteiro: ele envolve escrever no banco e usar credenciais.
>
> **Escopo:** aplica `20261129000000_rate_limit_buckets.sql` (rate limiting,
> G2/D9) e `20261129000100_harden_legal_rpc_grants.sql` (grants das RPCs legais,
> G12) em um projeto **de staging**. Produção tem roteiro e aprovação próprios
> (`docs/TESTE-REAL-PRODUCAO.md`).
>
> **Idempotência:** a migration 26 usa `if not exists`/`create or replace`; a 27
> é `revoke`/`grant`. Reaplicar não duplica tabela nem função, mas ainda assim
> registre a versão aplicada — o Supabase CLI usa
> `supabase_migrations.schema_migrations` para decidir o que falta.
>
> **Impacto se o código subir antes da migration:** o rate limiting é *fail-open*
> — login e reserva continuam funcionando, a proteção fica desligada e cada
> chamada emite `rate_limit_unavailable` com `reason: "rpc_error"` nos logs.
> Nada quebra, mas você fica sem limite até aplicar.

---

## 0. Pré-requisitos

- [ ] Projeto de **staging** identificado e confirmado pelo responsável (ref diferente de `peornypgltuueubmsucm`).
- [ ] Confirmado que a conexão/CLI aponta para essa ref de staging, nunca para produção.
- [ ] Acesso ao SQL Editor ou Supabase CLI com a `service_role`/`postgres`.
- [ ] Snapshot/backup do staging (Dashboard → Database → Backups) ou confirmação
      de que é um ambiente descartável.
- [ ] Janela combinada: as migrations são rápidas (segundos), mas o smoke test
      precisa de alguém olhando os logs.
- [ ] Variáveis do app de staging já configuradas (o código novo lê
      `RATE_LIMIT_HASH_SECRET` opcionalmente; sem ela usa a service-role key).

## 1. Inventário (somente leitura)

```bash
# lista local, com digest de cada arquivo
node scripts/migrations-report.mjs --last 5
```

```sql
-- no staging: o que já foi aplicado
select version, name
  from supabase_migrations.schema_migrations
 order by version desc
 limit 5;

-- confirma que as duas migrations ainda NÃO estão aplicadas
select count(*) as aplicadas
  from supabase_migrations.schema_migrations
 where version in ('20261129000000', '20261129000100');
-- esperado: 0
```

Anote os digests (`d02a36729840` para a 26 e `476ab9307228` para a 27 no commit
desta rodada) para provar depois que o conteúdo aplicado é o revisado.

## 2. Pré-condições verificadas no banco (antes de aplicar)

```sql
-- 2.1 a tabela de contadores ainda não existe
select to_regclass('public.rate_limit_buckets') as tabela;
-- esperado: null

-- 2.2 as RPCs de rate limiting ainda não existem
select proname from pg_proc
 where proname in ('consume_rate_limit', 'prune_rate_limit_buckets');
-- esperado: 0 linhas

-- 2.3 as três RPCs legais existem (a migration 27 depende delas)
select p.proname
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('record_legal_acceptances',
                     'has_current_legal_acceptances',
                     'get_pending_legal_documents');
-- esperado: 3 linhas

-- 2.4 situação ANTES (evidência do achado do G12): anon executa as três
select r.rolname as grantee, p.proname
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  left join pg_roles r on r.oid = a.grantee
 where n.nspname = 'public'
   and p.proname in ('record_legal_acceptances',
                     'has_current_legal_acceptances',
                     'get_pending_legal_documents')
   and a.privilege_type = 'EXECUTE'
 order by 1, 2;
-- esperado antes: linhas com grantee null (= PUBLIC) e/ou anon
```

## 3. Aplicação

Recomendado: `supabase db push` com o projeto de staging linkado, que aplica na
ordem dos nomes e registra a versão.

```bash
supabase link --project-ref <STAGING_PROJECT_REF>
supabase migration list          # local x remoto
supabase db push                 # aplica 20261129000000 e 20261129000100
```

Alternativa manual (SQL Editor), **uma migration por vez, na ordem**:

1. cole o conteúdo de `supabase/migrations/20261129000000_rate_limit_buckets.sql`;
2. confirme que terminou sem erro (`begin`/`commit` estão no arquivo);
3. cole o conteúdo de `supabase/migrations/20261129000100_harden_legal_rpc_grants.sql`;
4. registre as versões (o `db push` faz sozinho; no modo manual, insira):

```sql
insert into supabase_migrations.schema_migrations (version, name)
values
  ('20261129000000', 'rate_limit_buckets'),
  ('20261129000100', 'harden_legal_rpc_grants')
on conflict (version) do nothing;
```

> Se o `insert` falhar por causa do nome das colunas, rode
> `\d supabase_migrations.schema_migrations` e ajuste — **não** invente colunas.

## 4. Verificação pós-aplicação (somente leitura)

```sql
-- 4.1 tabela criada, RLS ligada
select relrowsecurity as rls, relforcerowsecurity as forcada
  from pg_class where oid = 'public.rate_limit_buckets'::regclass;
-- esperado: rls = true

-- 4.2 nenhuma política (nega tudo por padrão)
select policyname from pg_policies where tablename = 'rate_limit_buckets';
-- esperado: 0 linhas

-- 4.3 privilégios: só service_role
select grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public'
   and table_name = 'rate_limit_buckets'
 order by 1, 2;
-- esperado: apenas service_role

-- 4.4 funções security definer com search_path fixo
select proname, prosecdef, proconfig
  from pg_proc
 where proname in ('consume_rate_limit', 'prune_rate_limit_buckets');
-- esperado: prosecdef = true e proconfig com search_path=pg_catalog, public

-- 4.5 anon/authenticated NÃO executam as RPCs de rate limiting
select r.rolname as grantee, p.proname
  from pg_proc p
  cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  left join pg_roles r on r.oid = a.grantee
 where p.proname in ('consume_rate_limit', 'prune_rate_limit_buckets')
   and a.privilege_type = 'EXECUTE';
-- esperado: só service_role

-- 4.6 DEPOIS: as RPCs legais não respondem mais a anon (G12)
select coalesce(r.rolname, 'PUBLIC') as grantee, p.proname
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  left join pg_roles r on r.oid = a.grantee
 where n.nspname = 'public'
   and p.proname in ('record_legal_acceptances',
                     'has_current_legal_acceptances',
                     'get_pending_legal_documents')
   and a.privilege_type = 'EXECUTE'
 order by 2, 1;
-- esperado: authenticated e service_role; NENHUM PUBLIC/anon
```

Teste funcional do contador (usa a própria RPC como `service_role`, sem PII):

```sql
select * from public.consume_rate_limit(
  'smoke.check',
  encode(digest('staging-smoke', 'sha256'), 'hex'),
  2, 60
);
-- 1ª e 2ª chamada: allowed = true; 3ª: allowed = false e retry_after_seconds > 0
select public.prune_rate_limit_buckets();  -- devolve quantas linhas removeu
```

## 5. Smoke test na aplicação de staging

| # | Ação | Esperado |
| --- | --- | --- |
| S1 | `/login` com senha errada 11× | as 10 primeiras respondem "e-mail ou senha inválidos"; a 11ª mostra a mensagem de muitas tentativas com tempo de espera |
| S2 | Esperar a janela (5 min) e tentar de novo | volta a permitir (a janela é fixa) |
| S3 | `/cadastro` 6× com e-mails distintos no mesmo IP | a 6ª é barrada (`auth.signup`, 5/hora) |
| S4 | `/esqueci-senha` 6× | a 6ª é barrada com aviso de espera (`auth.recovery`, 5/15 min) |
| S5 | Criar 11 reservas com o mesmo cliente | a 11ª é barrada (`booking.create`, 10/10 min) |
| S6 | Duas abas/instâncias ao mesmo tempo | a contagem é compartilhada (contador no banco) |
| S7 | Abrir `/p/<slug>` público normalmente | nada é bloqueado (páginas públicas não têm limite de bucket) |
| S8 | `/api/cron` com `Authorization: Bearer <CRON_SECRET>` | 200 e `jobs.rateLimitBuckets` numérico |
| S9 | `/api/health` e `/api/health?deep=1` com o segredo | 200; `commit` igual ao deploy de staging |

Confira nos logs de função da Netlify: `rate_limit_blocked` aparece com
`bucket`, `limit`, `windowSeconds` e `retryAfterSeconds`; **nenhum** e-mail, IP,
telefone ou token pode aparecer. `rate_limit_unavailable` só deve aparecer se
`NEXT_PUBLIC_SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` estiverem ausentes no
ambiente.

## 6. Rollback (só se necessário)

```sql
begin;

-- 27: devolve o comportamento anterior (reabre anon — só faça isso se o
-- problema estiver nas RPCs legais)
grant execute on function public.record_legal_acceptances(jsonb) to anon;
grant execute on function public.has_current_legal_acceptances() to anon;
grant execute on function public.get_pending_legal_documents() to anon;

-- 26: remove o contador
drop function if exists public.consume_rate_limit(text, text, integer, integer);
drop function if exists public.prune_rate_limit_buckets(integer);
drop table if exists public.rate_limit_buckets;

delete from supabase_migrations.schema_migrations
 where version in ('20261129000000', '20261129000100');

commit;
```

Efeito colateral do rollback: o app volta a *fail-open* (evento
`rate_limit_unavailable`), exatamente como antes da migration. Nenhum dado de
negócio depende dessas estruturas — não há migração de dados a desfazer.

> **Não** use rollback para "limpar" o staging depois do teste: para zerar
> contadores, basta `truncate public.rate_limit_buckets` (dados sem PII) ou
> `select public.prune_rate_limit_buckets(60)`.

## 7. Registro de evidência (preencher e anexar à PR)

| Item | Valor |
| --- | --- |
| Projeto de staging (ref) | |
| Data/hora UTC | |
| Migration 26 — versão + digest | `20261129000000` / `d02a36729840` |
| Migration 27 — versão + digest | `20261129000100` / `476ab9307228` |
| 4.1–4.6 conferidos | sim/não |
| S1–S9 (resultado) | |
| Nº de linhas em `rate_limit_buckets` após o smoke | |
| Rollback necessário? | não |
| Responsável | |

## 8. O que este runbook **não** autoriza

- Aplicar em produção (use `docs/TESTE-REAL-PRODUCAO.md`, com aprovação).
- Alterar políticas de RLS, privilégios de outros objetos ou dados de negócio.
- Trocar secrets (`RATE_LIMIT_HASH_SECRET`, `CRON_SECRET`) sem registrar a
  rotação; ao trocar o segredo do HMAC, os contadores existentes deixam de casar
  e a proteção reinicia do zero (comportamento esperado).
- Ativar proteção de branch, criar tag ou publicar release.
 

## Adendo de auditoria — 2026-12-04 (BLOQUEADO)

A auditoria read-only do projeto informado como STAGING (`peornypgltuueubmsucm`, `sa-east-1`) encontrou cinco entradas remotas para 29 migrations na main. A quarta entrada remota (`20261116030651 / 20261116030700_harden_security_definer_grants`) não possui arquivo correspondente no commit de referência; o arquivo atual `20261123133000_harden_security_definer_grants.sql` tem SQL diferente e não pode ser considerado aplicado. Também foi constatado que a migration `20261116035000_fix_booking_idempotency_authorization.sql` não consta do histórico e a função remota `create_booking` não valida propriedade/evento no replay da chave de idempotência.

**Não executar `supabase db push` ainda.** A divergência do histórico não está explicada e há drift funcional de autorização. A migration 26 não existe no histórico e `public.rate_limit_buckets` está ausente; as RPCs `consume_rate_limit` e `prune_rate_limit_buckets` também estão ausentes. O detalhamento e as evidências estão em [AUDITORIA-STAGING-RECONCILIACAO-2026-12-04.md](AUDITORIA-STAGING-RECONCILIACAO-2026-12-04.md).

Status: **Bloqueado** — aguardar reconciliação documentada, diff integral do schema e validação local. Nenhuma migration foi aplicada nesta auditoria.
