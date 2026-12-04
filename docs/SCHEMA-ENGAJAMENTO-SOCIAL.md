# Schema de engajamento social — follows, reações, comentários e salvos (#90)

**Status:** implementado no repositório (`supabase/migrations/20261204100000_social_engagement_schema.sql`) e validado em PostgreSQL embutido. **Nada foi aplicado em Supabase remoto, staging ou produção.** A UI consome estas RPCs em entregas posteriores (#92/#93/#94), sem mudar o contrato de leitura do feed demo.

Base: `20261129120000_social_posts.sql` (posts e mídia) + contrato
[`CONTRATO-DOMINIO-MARCOU-SOCIAL.md`](CONTRATO-DOMINIO-MARCOU-SOCIAL.md)
(§2.2 fonte de verdade, §4.1 conteúdo, §4.4 bloqueio, §5 matriz de autorização).

---

## 1. Princípios aplicados

1. **O ator é sempre `auth.uid()`** — nenhuma RPC ou política aceita
   `userId`/`providerId` do cliente como identidade; só como alvo.
2. **Engajamento exige publicação real** — post `published` de provider
   `is_published`, provado pela função definer
   `social_post_is_engageable(uuid)` (as policies são security invoker e
   `social_posts` só é legível pelo dono, então o helper é obrigatório).
3. **Contadores transacionais e recontáveis** — `social_posts.like_count` e
   `comment_count` são mantidos por trigger no banco (qualquer caminho de
   escrita, inclusive moderação via `service_role`, atualiza o contador) e
   recontáveis por `recalculate_social_post_counters(uuid)`
   (exclusiva de `service_role`). O cliente nunca envia contagem.
4. **Exclusão lógica auditável** — comentário do autor vira
   `removed_by_user` (linha persiste); moderação usa `removed_by_moderation`,
   que o autor **não** pode reverter. Sem `DELETE` para `authenticated`.
5. **Leitura pública só por RPC com projeção mínima** — comentários visíveis
   via `get_public_social_comments` sem `userId`, e-mail, telefone ou estado
   interno; salvos e follows nunca são públicos por tabela.

## 2. Tabelas novas (todas com RLS; nenhuma política para `anon`)

| Tabela | PK / unicidade | Grants de cliente | Notas |
| --- | --- | --- | --- |
| `social_follows` | `(follower_id, provider_id)` | `SELECT/INSERT/DELETE` | segue provider **publicado** e que não seja próprio (`owner_id <> auth.uid()`); toggle idempotente |
| `social_reactions` | `(post_id, user_id, kind)` | `SELECT/INSERT/DELETE` | `kind` fixado em `like` por CHECK; insert direto exige post engageable |
| `social_saves` | `(user_id, post_id)` | `SELECT/INSERT/DELETE` | estritamente privado por conta |
| `social_comments` | `id` surrogate | `SELECT/INSERT/UPDATE` | corpo 1–600 pós-trim; status `visible`/`removed_by_user`/`removed_by_moderation`; autor só edita/remover_logicamente estados não moderados |

Alteração em tabela existente (aditiva): `social_posts` ganha
`like_count integer not null default 0` e `comment_count integer not null
default 0`. Nenhuma coluna existente é alterada ou removida.

## 3. RPCs e privilégios de EXECUTE

| Função | Papéis | Comportamento |
| --- | --- | --- |
| `toggle_social_reaction(post, kind)` | `authenticated` | toggle idempotente; retorna `{active, likeCount}`; recusa rascunho/provider oculto/tipo fora do catálogo |
| `toggle_social_save(post)` | `authenticated` | toggle idempotente; retorna `{saved}` |
| `toggle_social_follow(provider)` | `authenticated` | toggle idempotente; retorna `{following, followerCount}`; recusa próprio perfil, não publicado e inexistente |
| `add_social_comment(post, body)` | `authenticated` | valida corpo 1–600 e post engageable; retorna `{commentId, commentCount}` |
| `remove_social_comment(comment)` | `authenticated` | exclusão lógica do próprio comentário visível; retorna `{commentCount}` |
| `get_public_social_comments(post, cursor, limit)` | `anon + authenticated + service_role` | comentários visíveis com projeção mínima; paginação crescente por cursor; cursor inválido → primeira página; post indisponível → página vazia **sem revelar existência**; `limit` clampado 1–50 |
| `recalculate_social_post_counters(post)` | `service_role` | reconcilia contadores com o estado real (auditoria) |
| `social_post_is_engageable(post)` | `authenticated` (uso em policies/RPCs) | helper definer de leitura; somente prova de publicação |

Todas as funções são `security definer` com `search_path = pg_catalog, public`,
`EXECUTE` revogado de `public`/`anon`/`authenticated` antes do grant mínimo.
As funções de trigger (`social_reactions_apply_counter`,
`social_comments_apply_counter`) não têm EXECUTE para nenhum papel.

## 4. Integrações futuras (pontos de encaixe deliberados)

- **#92 (listas de conexões):** `social_follows_provider_idx` já sustenta
  listas por provider com paginação; contagem de seguidores é derivada.
- **#93 (UI de engajamento):** consumir as RPCs de toggle e a página de
  comentários; contadores exibidos vêm das respostas das RPCs/do feed.
- **#94 (feed com ranking):** estender `get_public_social_feed` para projetar
  `like_count`/`comment_count` — migration separada, sem tocar esta.
- **#103 (bloqueio):** as RPCs de mutação são o ponto único para acrescentar a
  verificação de bloqueio direcional entre contas (contrato §4.4); enquanto o
  bloqueio não existir, o comportamento é o documentado aqui.
- **#104 (antispam/OCR):** rate limiting de reações/comentários usa
  `consume_rate_limit()` existente; o gancho de inspeção de mídia é da #84
  (Frente A de perfis/mídia).
- **#105 (moderação):** `removed_by_moderation` já é terminal para o autor;
  fila/cases/sanções entram nesta issue.

## 5. Decisão documentada: `authorName` na projeção pública

A RPC pública de comentários projeta `profiles.display_name` do autor do
comentário (nome público de exibição da conta, sem e-mail/telefone). A
identidade social canônica de exibição seguirá da #83/#86 (perfis combináveis
e vitrine pública — Frente A); quando isso existir, a projeção pode evoluir
por migration própria sem quebrar a UI.

## 6. Rollback

Migration aditiva; rollback na ordem inversa, sem tocar agendamento,
descoberta, painel nem a fundação social_posts:

```sql
drop function public.get_public_social_comments(uuid, uuid, integer);
drop function public.remove_social_comment(uuid);
drop function public.add_social_comment(uuid, text);
drop function public.toggle_social_follow(uuid);
drop function public.toggle_social_save(uuid);
drop function public.toggle_social_reaction(uuid, text);
drop function public.recalculate_social_post_counters(uuid);
drop table public.social_comments;
drop table public.social_saves;
drop table public.social_reactions;
drop table public.social_follows;
alter table public.social_posts
  drop column if exists comment_count,
  drop column if exists like_count;
drop function public.social_comments_apply_counter();
drop function public.social_reactions_apply_counter();
drop function public.social_post_is_engageable(uuid);
```

Os triggers caem junto com as tabelas; nenhuma tabela legada é alterada.

## 7. Validação executada (04/12/2026, nesta rodada)

- `node scripts/social-engagement-check.mjs` (novo, encadeado em
  `npm run test:db`): **52/52** — idempotência (toggle e corrida concorrente),
  RLS negativo entre contas, contadores transacionais, exclusão lógica
  auditável, moderação `service_role`, projeção pública mínima e reconciliação.
- `node scripts/privileges-check.mjs` (fases before/after): matriz **conforme
  o contrato** com as 4 tabelas novas.
- `node scripts/rls-isolation-check.mjs`: **81/81** com as allowlists
  atualizadas (1 função para `anon`, 6 para `authenticated`).
- Harnesses sem relação de data que aplicam todas as migrations, incluindo a
  nova: `identity` 32/0, `discovery` 40/0, `calendar` 119/0, `rate-limit` 30/0.
- `npm run lint` (0 erros), `npm run typecheck` (0 erros),
  `npm run audit` (0 falhas), `npm run build` (sucesso), suíte Vitest (583
  passando; 6 falhas **pré-existentes** em
  `src/domain/bookings/availability.test.ts` e nos harnesses com datas fixas
  `2026-12-01..04` — `db-check`, `social-foundation` 51/1 e
  `booking-concurrency` 18/7 — reproduzidas na `main` limpa sem este diff;
  causa: datas que eram futuras quando escritas e venceram em 04/12/2026).

## 8. Pendências do responsável

- Aplicar esta migration em staging/produção quando aprovada (runbook em
  [`TESTE-REAL-PRODUCAO.md`](TESTE-REAL-PRODUCAO.md) §1, entrada 29).
- Corrigir a sensibilidade a datas dos testes de disponibilidade/db-check
  (fora do escopo desta PR; pertence à área de bookings).
- Decidir o ritmo das RPCs de engajamento na UI (#93) após a #84 (pipeline de
  mídia) da Frente A liberar a #91.
