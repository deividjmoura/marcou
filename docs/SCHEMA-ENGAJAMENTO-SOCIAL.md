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
  `npm run audit` (0 falhas), `npm run build` (sucesso) e suíte Vitest
  completa (69 arquivos / 589 testes). A sensibilidade a datas que derrubava
  `availability.test.ts` e os harnesses `db-check`, `social-foundation-check`
  e `booking-concurrency` (datas fixas `2026-12-01..29` vencidas em
  04/12/2026) foi corrigida em commit separado `test(booking)` nesta mesma
  PR; a cadeia `npm run test:db` fecha 100% verde com os 10 harnesses.

## 8. Listas de conexões e estado de follow (#92)

Migration `20261204130000_social_follow_lists.sql` — **nenhuma tabela é criada ou alterada**; apenas funções de leitura com projeção mínima e o ponto único de decisão de follow.

**Decisão de privacidade (beta):** seguir um perfil profissional publicado é um ato público — a lista de seguidores de um provider publicado é projeção pública mínima (`displayName`, `providerSlug` quando o seguidor tem perfil publicado próprio, `avatarPath`, `followedAt`). **Nunca expõe o uuid da conta de autenticação**: o cursor público é um token opaco (digest md5 de `created_at|follower_id`), e cursor inválido/adulterado cai na primeira página. A lista "seguindo" é **privada do próprio titular** (ator sempre `auth.uid()`; nenhum parâmetro de usuário é aceito do cliente) e sinaliza `isPublished` para a UI dimir providers que saíram do ar. Contadores de follow são derivados por `count(*)` na consulta — recontáveis por construção; materializar em `providers` é decisão da #86/#88 se desempenho exigir (não feito para não cruzar com a Frente A).

| Função | Papéis | Comportamento |
| --- | --- | --- |
| `get_public_provider_followers(provider, cursor, limit)` | `anon + authenticated + service_role` | seguidores de provider publicado; provider oculto/não publicado → página vazia com `followerCount` 0, sem revelar existência; `limit` clampado 1–50 |
| `get_account_following(cursor, limit)` | `authenticated` | lista privada "seguindo" do próprio titular, paginação por cursor (uuid do provider) |
| `get_social_follow_state(provider)` | `anon + authenticated + service_role` | `{following, followerCount}` para botões em perfil/cards; anon sempre `following: false`; provider não publicado → zeros |
| `social_follow_allowed(follower, provider)` | `authenticated` (uso interno das RPCs) | **ponto único de decisão**: perfil publicado e não próprio. O bloqueio direcional/suspensão (#103) estende **esta função** — nenhuma RPC de follow precisará ser reescrita, sem ciclo de dependência |

`toggle_social_follow` passa a derivar a decisão de `social_follow_allowed` (comportamento observável idêntico ao da #90: idempotente, contagem real). Os "estados de botão em perfil/cards" são consumidos pela #86 (Frente A — dona do perfil `/p/[slug]`) e pela #95; esta entrega entrega o contrato pronto.

Rollback: `drop function` das quatro acima + recriar `toggle_social_follow` da versão da migration `20261204100000` (ou restaurar do git).

## 9. Segurança pessoal: bloquear, silenciar e denunciar (#103)

Migration `20261204140000_social_safety_blocks_mutes_reports.sql` — três tabelas novas com RLS e atualização in-place de três funções do engajamento.

| Tabela | RLS | Grants de cliente | Notas |
| --- | --- | --- | --- |
| `social_blocks` | policies do próprio `blocker` | `SELECT/INSERT/DELETE` | bloqueio **direcional** (contrato §4.4); `CHECK` contra auto-bloqueio; índice reverso para consulta em qualquer direção |
| `social_mutes` | policies do próprio `muter` | `SELECT/INSERT/DELETE` | privado; **sem efeito sobre ações do outro** — filtragem de leitura nas superfícies do visualizador (#94/#95) |
| `social_reports` | policy de INSERT apenas | **`INSERT` only** | fila invisível ao cliente (leitura exclusiva `service_role`, #105); `unique (reporter_id, post_id)`; `post_id` vira `null` se o post sumir, com `reported_provider_id` preservado para auditoria |

**Enforcement no servidor** (critério de aceite da issue): as policies de INSERT de `social_reactions` e `social_comments` ganham uma policy **RESTRICTIVE** (`social_*_pair_not_blocked`) que soma-se por AND às permissive existentes — a via direta de tabela (PostgREST) também recusa par com bloqueio em qualquer direção. `social_follow_allowed` (#92) passou a verificar bloqueio nos dois sentidos, e as RPCs `toggle_social_reaction`/`add_social_comment` recusam com a **mesma mensagem de post indisponível** (não revela se a causa é estado ou bloqueio).

**Decisões de produto documentadas:**
- Bloquear **remove follows existentes entre as partes** (o contrato proíbe "seguir" entre bloqueados; diferente de reserva ativa, que nunca é alterada).
- Mensagens de recusa idênticas para bloqueio e indisponibilidade (não vaza o motivo).
- Denúncia única por (usuário, post); repetição devolve `{reportId, alreadyReported: true}` — confirmação ao denunciante sem tempestade. Rate limiting de denúncias fica na #104 (lacuna conhecida).
- Denúncia exige post *engageable* (publicado de provider publicado); motivo do catálogo `spam/harassment/inappropriate_content/impersonation/other`; detalhe opcional 1–500 (`null` quando ausente — string vazia viola o CHECK).

Funções novas: `block_social_account`, `unblock_social_account`, `mute_social_account`, `unmute_social_account`, `report_social_post` (todas `authenticated`, idempotentes), `social_accounts_blocked` (uso interno `service_role`) e `social_post_pair_blocked` (uso em policies/RPCs, `authenticated` — provado pelo harness que a via direta respeita o bloqueio).

Rollback: `drop function` das RPCs novas e restaurar `social_follow_allowed`/`toggle_social_reaction`/`add_social_comment` das migrations `20261204100000`/`20261204130000`; depois `drop table` de `social_reports`, `social_mutes`, `social_blocks` (com as policies). Nenhuma tabela de engajamento existente é alterada.

## 10. Pendências do responsável

- Aplicar esta migration em staging/produção quando aprovada (runbook em
  [`TESTE-REAL-PRODUCAO.md`](TESTE-REAL-PRODUCAO.md) §1, entrada 29).
- Decidir o ritmo das RPCs de engajamento na UI (#93) após a #84 (pipeline de
  mídia) da Frente A liberar a #91.
