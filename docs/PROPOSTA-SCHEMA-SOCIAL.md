# Proposta de schema — Marcou Social (publicações e mídia)

> **Status:** proposta em revisão. **Nenhum arquivo foi criado em
> `supabase/migrations/`** e nada foi aplicado em Supabase local, staging ou
> produção. Depende de `OWNER_DECISION` (ver §9) antes de virar migration.
>
> Base: `main` = `b6606fd`. Última migration no repositório:
> `20261129000100_harden_legal_rpc_grants.sql` — uma nova migration precisaria de
> versão **maior** (sugestão: `20261129120000_social_posts.sql`).

A camada de experiência já existe e consome um contrato estável
(`src/lib/social/types.ts` + `fixtures/social-demo/feed.json`). Este documento
mapeia cada campo do contrato para o banco, para que a troca de fixture por
consulta real não mude a UI nem o contrato de leitura.

---

## 1. Princípios

1. **Publicação é do prestador, não do usuário avulso.** Todo post pertence a um
   `provider_id`; o autor exibido é o perfil profissional (`providers` +
   `profiles`), coerente com `/p/[slug]`.
2. **Serviço referenciado, nunca duplicado.** O vínculo com `services` é por FK;
   preço e duração continuam vindo do serviço real, não do post.
3. **Mídia é Storage, não base64.** Tabela guarda caminho, dimensões e alt text;
   binário fica no bucket privado e é servido por URL assinada.
4. **Publicação nasce em `draft` ou `pending`.** Nada público sem moderação
   mínima (ao menos revisão assíncrona e denúncia).
5. **Leitura pública é `security definer` com `security_invoker` e projeção
   mínima** — mesma disciplina de descoberta (`docs/DISCOVERY-TAXONOMY.md`).

---

## 2. DDL proposto (rascunho, não aplicado)

```sql
-- social_posts: uma publicação
create table public.social_posts (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.providers (id) on delete cascade,
  kind text not null check (kind in ('result','before_after','portfolio','product','news','tip')),
  caption text not null check (char_length(btrim(caption)) between 12 and 600),
  status text not null default 'draft'
    check (status in ('draft','pending','published','rejected','archived')),
  service_id uuid references public.services (id) on delete set null,
  product_name text check (product_name is null or char_length(btrim(product_name)) between 2 and 80),
  category_slug text references public.service_categories (slug) on delete set null,
  rejection_reason text check (rejection_reason is null or char_length(btrim(rejection_reason)) between 8 and 300),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint social_posts_published_needs_date
    check (status <> 'published' or published_at is not null),
  constraint social_posts_product_needs_name
    check (kind <> 'product' or product_name is not null)
);

create index social_posts_feed_idx
  on public.social_posts (status, published_at desc, id desc);
create index social_posts_provider_idx
  on public.social_posts (provider_id, published_at desc)
  where status = 'published';
create index social_posts_category_idx
  on public.social_posts (category_slug, published_at desc)
  where status = 'published';

-- social_post_media: até 4 mídias por publicação
create table public.social_post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.social_posts (id) on delete cascade,
  position smallint not null check (position between 0 and 3),
  storage_path text not null check (char_length(storage_path) between 8 and 300),
  role text not null default 'single'
    check (role in ('single','before','after')),
  aspect text not null check (aspect in ('portrait','square','landscape')),
  alt_text text not null check (char_length(btrim(alt_text)) between 6 and 160),
  width integer check (width is null or width between 240 and 4000),
  height integer check (height is null or height between 240 and 4000),
  created_at timestamptz not null default now(),
  unique (post_id, position),
  unique (post_id, role)
);

-- regra de produto que o contrato já exige
create or replace function public.enforce_social_media_shape()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  total integer;
  befores integer;
  afters integer;
begin
  select count(*), count(*) filter (where role = 'before'), count(*) filter (where role = 'after')
    into total, befores, afters
  from public.social_post_media
  where post_id = new.post_id;

  if total > 4 then
    raise exception 'social_post_media: máximo de 4 mídias por publicação';
  end if;

  if (befores > 1 or afters > 1) then
    raise exception 'social_post_media: no máximo uma mídia por papel';
  end if;

  if (befores + afters) > 0 and (befores <> 1 or afters <> 1) then
    raise exception 'social_post_media: antes-e-depois exige exatamente 2 mídias';
  end if;

  return new;
end;
$$;

revoke execute on function public.enforce_social_media_shape() from public;
```

> `before_after` com duas mídias é validado por trigger (e não por `check`
> entre tabelas). A validação também permanece no servidor de aplicação
> (`src/lib/social/composer.ts`), porque a mensagem precisa ser amigável.

---

## 3. RLS e privilégios

| Tabela | `anon` | `authenticated` (dono) | `service_role` |
| --- | --- | --- | --- |
| `social_posts` | `select` só `status='published'` via RPC pública | CRUD só dos posts do próprio `provider_id`; nunca `select` de rascunho alheio | tudo (moderação, jobs) |
| `social_post_media` | `select` somente via RPC pública, sem `storage_path` cru | CRUD vinculado ao post do dono | tudo |

Regras:

- RLS habilitado nas duas tabelas; nenhuma política para `anon` que exponha
  `storage_path`, `rejection_reason` ou rascunhos.
- RPC `get_public_social_feed(cursor uuid, category text, limit int)` com
  `security definer`, `set search_path = pg_catalog, public`, projeção explícita
  (sem colunas internas), limite entre 1 e 24 e cursor inválido → topo.
- `revoke execute` de `public`/`anon` em todas as funções; `grant execute` mínimo
  a `anon`/`authenticated` apenas nas RPCs de leitura pública.
- `provider_id` é derivado do `auth.uid()`, nunca aceito do cliente.

---

## 4. Storage

- Bucket **privado** `social-media` (mesmo padrão de `provider-avatar`).
- Caminho obrigatório: `social/<provider_id>/<post_id>/<uuid>.<ext>` — política
  por prefixo, igual ao avatar, para provar isolamento entre prestadores.
- Tipos aceitos: `image/jpeg`, `image/png`, `image/webp`; limite de 8 MB por
  arquivo; validação server-side por assinatura, não por `Content-Type`.
- Leitura pública via URL assinada de curta duração (ou rota de proxy com cache),
  nunca `public: true` no bucket.

---

## 5. Moderação e denúncia

Mínimo para abrir o feed ao público:

1. **Fila de moderação:** `status='pending'` → revisão humana ou heurística;
   `rejected` com `rejection_reason` visível só ao dono.
2. **Denúncia:** tabela `social_reports (id, post_id, reporter_id, reason, status,
   created_at)` com RLS de inserção para `authenticated` e leitura só para
   `service_role`. A UI só mostra "denunciar" quando houver destino real.
3. **Bloqueio/ocultação de prestador:** reutilizar o mecanismo existente de
   prestador oculto (`providers.hidden` ou equivalente já usado na descoberta).
4. **Rate limit:** publicar 10/dia e denunciar 20/dia por usuário, reutilizando
   `consume_rate_limit()` já existente.

---

## 6. Contrato UI → banco

| Campo do contrato (`SocialPost`) | Origem no banco |
| --- | --- |
| `id` | `social_posts.id` (prefixo `demo_` só no fixture) |
| `authorSlug`, `authorName`, `authorAvatarUrl` | `providers.slug`, `profiles.display_name`, Storage do avatar |
| `category.slug`/`label` | `social_posts.category_slug` → `service_categories` |
| `kind` | `social_posts.kind` |
| `caption` | `social_posts.caption` |
| `createdAt` | `social_posts.published_at` |
| `service.name` / `durationMinutes` | `services.name` / `services.duration_minutes` |
| `service.priceCents` | **não** vai para o post; se exibido, vem do serviço real |
| `service.bookableProviderSlug` | `providers.slug` quando o serviço aceita reserva |
| `product.name` | `social_posts.product_name` |
| `media[].url/aspect/alt` | `social_post_media` + URL assinada |
| `likes` | **não** existe ainda (#93) — remover do contrato público quando real |

Trocar fixture por banco não deve exigir mudança em `src/app/social/**`; apenas em
`src/server/social.ts` e no formato de `media[].url`.

---

## 7. Testes que a migration precisa trazer

- `scripts/social-foundation-check.mjs` (padrão existente): catálogo, RLS, grants,
  `security_invoker`, policies.
- `scripts/rls-isolation-check.mjs`: dois prestadores não se enxergam; rascunho de
  A invisível para B; `anon` não lê rascunho; mídia de post oculto não vaza.
- `scripts/db-check.mjs`: limite de 4 mídias, antes-e-depois com 2, `published`
  exige `published_at`, cursor inválido cai no topo, paginação estável.
- `scripts/privileges-check.mjs`: `service_role`-only onde couber.

---

## 8. Rollback

Migration aditiva: `drop table public.social_post_media; drop table public.social_posts;`
com as funções e políticas antes. Bucket vazio é removível sem perda. Nenhuma
tabela existente é alterada, então o rollback não afeta agendamento, descoberta nem
painel.

---

## 9. Decisões que dependem do responsável (`OWNER_DECISION`)

1. **Moderação:** revisão humana antes de publicar (`pending` obrigatório) ou
   publicação direta com denúncia posterior?
2. **Escopo de autor:** só prestador com perfil publicado pode publicar, ou também
   prestador em rascunho (para construir portfólio antes de abrir agenda)?
3. **Portfólio x feed:** portfólio é uma coleção curada (ordenável, fixável) ou é
   simplesmente o filtro `kind='portfolio'`?
4. **Retenção de mídia:** por quanto tempo guardar publicação removida (30/90 dias)
   antes de apagar do Storage?
5. **Engajamento:** curtidas entram nesta fase (#93) ou o feed sai só com leitura +
   compartilhamento?
6. **Alcance:** o feed é global por categoria ou prioriza raio/localidade
   (reaproveitando `provider_service_areas`)?

Cada resposta altera colunas e testes; por isso a migration não foi escrita.
