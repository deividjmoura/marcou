-- Marcou Social — Issue #90: schema do grafo social e engajamento com RLS.
-- Segue a fundação `20261129120000_social_posts.sql` (posts e mídia) e o
-- contrato `docs/CONTRATO-DOMINIO-MARCOU-SOCIAL.md`:
--   * follows, reações, comentários e salvos pertencem à conta autenticada
--     (`auth.uid()`); papel, ownership e visibilidade nunca vêm do cliente;
--   * engajamento só existe sobre post publicado de provider publicado;
--   * contadores são transacionais (trigger no banco) e recontáveis;
--   * exclusão de comentário é lógica e auditável (sem hard delete do autor);
--   * leitura pública passa por RPC com projeção mínima, nunca SELECT *.
-- Aditivo e reversível: além das 4 tabelas novas, apenas acrescenta colunas
-- de contador a `social_posts` (rollback = drop das tabelas/funções + drop
-- das colunas). Nenhuma tabela existente tem coluna alterada ou removida.

-- ---------------------------------------------------------------------------
-- Contadores derivados em social_posts (mantidos por trigger, recontáveis)
-- ---------------------------------------------------------------------------
alter table public.social_posts
  add column like_count integer not null default 0,
  add column comment_count integer not null default 0;

comment on column public.social_posts.like_count is
  'Contador transacional de reações visíveis; recontável via recalculate_social_post_counters.';
comment on column public.social_posts.comment_count is
  'Contador transacional de comentários com status visible; recontável via recalculate_social_post_counters.';

-- ---------------------------------------------------------------------------
-- social_follows: seguir perfis profissionais (conta autenticada → provider)
-- ---------------------------------------------------------------------------
create table public.social_follows (
  follower_id uuid not null references auth.users (id) on delete cascade,
  provider_id uuid not null references public.providers (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, provider_id)
);

create index social_follows_provider_idx
  on public.social_follows (provider_id, created_at desc);

-- ---------------------------------------------------------------------------
-- social_reactions: reação idempotente por (post, usuário, tipo)
-- ---------------------------------------------------------------------------
create table public.social_reactions (
  post_id uuid not null references public.social_posts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null default 'like' check (kind in ('like')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id, kind)
);

create index social_reactions_user_idx
  on public.social_reactions (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- social_saves: coleção privada por conta (nada de leitura pública)
-- ---------------------------------------------------------------------------
create table public.social_saves (
  user_id uuid not null references auth.users (id) on delete cascade,
  post_id uuid not null references public.social_posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create index social_saves_user_idx
  on public.social_saves (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- social_comments: comentário com exclusão lógica e auditável
-- ---------------------------------------------------------------------------
create table public.social_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.social_posts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 600),
  status text not null default 'visible'
    check (status in ('visible', 'removed_by_user', 'removed_by_moderation')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index social_comments_post_idx
  on public.social_comments (post_id, created_at, id)
  where status = 'visible';

-- ---------------------------------------------------------------------------
-- Helper SECURITY DEFINER: engajamento exige post publicado de provider
-- publicado. Necessário porque as policies de escrita são security invoker e
-- `social_posts` é legível apenas pelo dono — sem o helper, nenhum terceiro
-- conseguiria reagir/comentar/salvar.
-- ---------------------------------------------------------------------------
create or replace function public.social_post_is_engageable(p_post_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.social_posts sp
    join public.providers p on p.id = sp.provider_id
    where sp.id = p_post_id
      and sp.status = 'published'
      and p.is_published
  );
$$;

revoke all on function public.social_post_is_engageable(uuid) from public;
revoke execute on function public.social_post_is_engageable(uuid)
  from public, anon, authenticated;
grant execute on function public.social_post_is_engageable(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Triggers de contadores: transacionais, independentes do caminho de escrita
-- (RPC, painel do dono ou moderação via service_role).
-- ---------------------------------------------------------------------------
create or replace function public.social_reactions_apply_counter()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'INSERT' and new.kind = 'like' then
    update public.social_posts
       set like_count = like_count + 1
     where id = new.post_id;
    return new;
  end if;

  if tg_op = 'DELETE' and old.kind = 'like' then
    update public.social_posts
       set like_count = greatest(like_count - 1, 0)
     where id = old.post_id;
    return old;
  end if;

  return coalesce(new, old);
end;
$$;

create trigger social_reactions_counter
  after insert or delete on public.social_reactions
  for each row
  execute function public.social_reactions_apply_counter();

create or replace function public.social_comments_apply_counter()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_delta integer := 0;
  v_row uuid;
begin
  v_row := coalesce(new.post_id, old.post_id);

  if tg_op = 'INSERT' then
    if new.status = 'visible' then v_delta := 1; end if;
  elsif tg_op = 'DELETE' then
    if old.status = 'visible' then v_delta := -1; end if;
  else
    -- UPDATE de status: conta apenas a mudança de visibilidade.
    if old.status <> 'visible' and new.status = 'visible' then
      v_delta := 1;
    elsif old.status = 'visible' and new.status <> 'visible' then
      v_delta := -1;
    end if;
  end if;

  if v_delta <> 0 then
    update public.social_posts
       set comment_count = greatest(comment_count + v_delta, 0)
     where id = v_row;
  end if;

  return coalesce(new, old);
end;
$$;

create trigger social_comments_counter
  after insert or update of status or delete on public.social_comments
  for each row
  execute function public.social_comments_apply_counter();

revoke all on function public.social_reactions_apply_counter() from public;
revoke execute on function public.social_reactions_apply_counter()
  from public, anon, authenticated;
revoke all on function public.social_comments_apply_counter() from public;
revoke execute on function public.social_comments_apply_counter()
  from public, anon, authenticated;

-- Recontagem para auditoria/reconciliação: exclusiva de service_role.
create or replace function public.recalculate_social_post_counters(p_post_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_likes integer;
  v_comments integer;
begin
  select
    count(*) filter (where r.kind = 'like'),
    (select count(*) from public.social_comments c
      where c.post_id = p_post_id and c.status = 'visible')
  into v_likes, v_comments
  from public.social_reactions r
  where r.post_id = p_post_id;

  update public.social_posts
     set like_count = coalesce(v_likes, 0),
         comment_count = coalesce(v_comments, 0)
   where id = p_post_id;

  return jsonb_build_object(
    'likeCount', coalesce(v_likes, 0),
    'commentCount', coalesce(v_comments, 0)
  );
end;
$$;

revoke all on function public.recalculate_social_post_counters(uuid) from public;
revoke execute on function public.recalculate_social_post_counters(uuid)
  from public, anon, authenticated;
grant execute on function public.recalculate_social_post_counters(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- RLS: nenhuma política para anon; toda escrita deriva o ator de auth.uid()
-- e valida o alvo por função definer ou subconsulta em tabelas legíveis.
-- ---------------------------------------------------------------------------
alter table public.social_follows enable row level security;
alter table public.social_reactions enable row level security;
alter table public.social_saves enable row level security;
alter table public.social_comments enable row level security;

-- follows -------------------------------------------------------------------
create policy social_follows_owner_select
  on public.social_follows for select to authenticated
  using (follower_id = (select auth.uid()));

create policy social_follows_owner_insert
  on public.social_follows for insert to authenticated
  with check (
    follower_id = (select auth.uid())
    and exists (
      select 1 from public.providers p
      where p.id = provider_id
        and p.is_published
        and p.owner_id <> (select auth.uid())
    )
  );

create policy social_follows_owner_delete
  on public.social_follows for delete to authenticated
  using (follower_id = (select auth.uid()));

-- reactions -----------------------------------------------------------------
create policy social_reactions_owner_select
  on public.social_reactions for select to authenticated
  using (user_id = (select auth.uid()));

create policy social_reactions_owner_insert
  on public.social_reactions for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.social_post_is_engageable(post_id)
  );

create policy social_reactions_owner_delete
  on public.social_reactions for delete to authenticated
  using (user_id = (select auth.uid()));

-- saves ---------------------------------------------------------------------
create policy social_saves_owner_select
  on public.social_saves for select to authenticated
  using (user_id = (select auth.uid()));

create policy social_saves_owner_insert
  on public.social_saves for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.social_post_is_engageable(post_id)
  );

create policy social_saves_owner_delete
  on public.social_saves for delete to authenticated
  using (user_id = (select auth.uid()));

-- comments ------------------------------------------------------------------
-- O autor enxerga apenas os próprios comentários (inclusive removidos, para
-- auditoria da própria conta); comentários de terceiros só via RPC pública.
create policy social_comments_owner_select
  on public.social_comments for select to authenticated
  using (user_id = (select auth.uid()));

create policy social_comments_owner_insert
  on public.social_comments for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'visible'
    and public.social_post_is_engageable(post_id)
  );

-- O autor edita/remover_logicamente apenas comentários ainda não moderados;
-- `removed_by_moderation` é terminal para o autor (auditoria preservada).
create policy social_comments_owner_update
  on public.social_comments for update to authenticated
  using (
    user_id = (select auth.uid())
    and status in ('visible', 'removed_by_user')
  )
  with check (
    user_id = (select auth.uid())
    and status in ('visible', 'removed_by_user')
  );

-- ---------------------------------------------------------------------------
-- Privilégios mínimos por tabela (a matriz de privileges-check valida).
-- ---------------------------------------------------------------------------
revoke all on table public.social_follows from public, anon, authenticated;
revoke all on table public.social_reactions from public, anon, authenticated;
revoke all on table public.social_saves from public, anon, authenticated;
revoke all on table public.social_comments from public, anon, authenticated;

grant select, insert, delete on table public.social_follows to authenticated;
grant select, insert, delete on table public.social_reactions to authenticated;
grant select, insert, delete on table public.social_saves to authenticated;
grant select, insert, update on table public.social_comments to authenticated;

grant all on table public.social_follows to service_role;
grant all on table public.social_reactions to service_role;
grant all on table public.social_saves to service_role;
grant all on table public.social_comments to service_role;

-- ---------------------------------------------------------------------------
-- RPCs estritas de mutação (idempotentes, ator sempre auth.uid()).
-- ---------------------------------------------------------------------------
create or replace function public.toggle_social_reaction(
  p_post_id uuid,
  p_kind text default 'like'
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_active boolean;
  v_count integer;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if p_kind is null or p_kind <> 'like' then
    raise exception 'tipo de reação não suportado';
  end if;

  if not public.social_post_is_engageable(p_post_id) then
    raise exception 'publicação não disponível para reação';
  end if;

  delete from public.social_reactions
   where post_id = p_post_id and user_id = v_user and kind = p_kind;

  if not found then
    insert into public.social_reactions (post_id, user_id, kind)
    values (p_post_id, v_user, p_kind)
    on conflict (post_id, user_id, kind) do nothing;
  end if;

  select exists (
    select 1 from public.social_reactions
     where post_id = p_post_id and user_id = v_user and kind = p_kind
  ) into v_active;

  select like_count into v_count
    from public.social_posts where id = p_post_id;

  return jsonb_build_object('active', v_active, 'likeCount', coalesce(v_count, 0));
end;
$$;

create or replace function public.toggle_social_save(p_post_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_saved boolean;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if not public.social_post_is_engageable(p_post_id) then
    raise exception 'publicação não disponível para salvar';
  end if;

  delete from public.social_saves
   where post_id = p_post_id and user_id = v_user;

  if not found then
    insert into public.social_saves (post_id, user_id)
    values (p_post_id, v_user)
    on conflict (user_id, post_id) do nothing;
  end if;

  select exists (
    select 1 from public.social_saves
     where post_id = p_post_id and user_id = v_user
  ) into v_saved;

  return jsonb_build_object('saved', v_saved);
end;
$$;

create or replace function public.toggle_social_follow(p_provider_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_following boolean;
  v_count integer;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if not exists (
    select 1 from public.providers p
     where p.id = p_provider_id
       and p.is_published
       and p.owner_id <> v_user
  ) then
    raise exception 'perfil profissional não disponível para seguir';
  end if;

  delete from public.social_follows
   where follower_id = v_user and provider_id = p_provider_id;

  if not found then
    insert into public.social_follows (follower_id, provider_id)
    values (v_user, p_provider_id)
    on conflict (follower_id, provider_id) do nothing;
  end if;

  select exists (
    select 1 from public.social_follows
     where follower_id = v_user and provider_id = p_provider_id
  ) into v_following;

  select count(*) into v_count
    from public.social_follows where provider_id = p_provider_id;

  return jsonb_build_object('following', v_following, 'followerCount', v_count);
end;
$$;

create or replace function public.add_social_comment(p_post_id uuid, p_body text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_body text := btrim(coalesce(p_body, ''));
  v_comment_id uuid;
  v_count integer;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if char_length(v_body) < 1 or char_length(v_body) > 600 then
    raise exception 'comentário deve ter entre 1 e 600 caracteres';
  end if;

  if not public.social_post_is_engageable(p_post_id) then
    raise exception 'publicação não disponível para comentar';
  end if;

  insert into public.social_comments (post_id, user_id, body)
  values (p_post_id, v_user, v_body)
  returning id into v_comment_id;

  select comment_count into v_count
    from public.social_posts where id = p_post_id;

  return jsonb_build_object('commentId', v_comment_id, 'commentCount', coalesce(v_count, 0));
end;
$$;

create or replace function public.remove_social_comment(p_comment_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_post_id uuid;
  v_count integer;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  update public.social_comments
     set status = 'removed_by_user', updated_at = now()
   where id = p_comment_id
     and user_id = v_user
     and status = 'visible'
  returning post_id into v_post_id;

  if v_post_id is null then
    raise exception 'comentário não disponível para remoção';
  end if;

  select comment_count into v_count
    from public.social_posts where id = v_post_id;

  return jsonb_build_object('commentCount', coalesce(v_count, 0));
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC pública de leitura de comentários: projeção mínima (sem userId,
-- e-mail, telefone, status interno ou dados privados), paginação por cursor
-- crescente, cursor inválido → primeira página, post indisponível → página
-- vazia (sem revelar existência).
-- ---------------------------------------------------------------------------
create or replace function public.get_public_social_comments(
  p_post_id uuid,
  p_cursor uuid default null,
  p_limit integer default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
  v_cursor_created_at timestamptz;
  v_cursor_id uuid;
  v_rows jsonb;
  v_has_more boolean;
begin
  if not public.social_post_is_engageable(p_post_id) then
    return jsonb_build_object('items', '[]'::jsonb, 'hasMore', false);
  end if;

  if p_cursor is not null then
    select c.created_at, c.id
      into v_cursor_created_at, v_cursor_id
      from public.social_comments c
     where c.id = p_cursor
       and c.post_id = p_post_id
       and c.status = 'visible';
  end if;

  with page as (
    select
      c.id, c.body, c.created_at,
      pr.display_name as author_name
    from public.social_comments c
    join public.profiles pr on pr.id = c.user_id
    where c.post_id = p_post_id
      and c.status = 'visible'
      and (
        v_cursor_created_at is null
        or (c.created_at, c.id) > (v_cursor_created_at, v_cursor_id)
      )
    order by c.created_at asc, c.id asc
    limit v_limit + 1
  ),
  limited as (select * from page limit v_limit)
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', limited.id,
          'body', limited.body,
          'createdAt', limited.created_at,
          'authorName', limited.author_name
        ) order by limited.created_at asc, limited.id asc
      ), '[]'::jsonb),
    (select count(*) > v_limit from page)
  into v_rows, v_has_more
  from limited;

  return jsonb_build_object(
    'items', coalesce(v_rows, '[]'::jsonb),
    'hasMore', coalesce(v_has_more, false)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants de funções: revoke amplo primeiro, concessão mínima depois.
-- ---------------------------------------------------------------------------
revoke all on function public.toggle_social_reaction(uuid, text) from public;
revoke execute on function public.toggle_social_reaction(uuid, text)
  from public, anon, authenticated;
grant execute on function public.toggle_social_reaction(uuid, text) to authenticated;

revoke all on function public.toggle_social_save(uuid) from public;
revoke execute on function public.toggle_social_save(uuid)
  from public, anon, authenticated;
grant execute on function public.toggle_social_save(uuid) to authenticated;

revoke all on function public.toggle_social_follow(uuid) from public;
revoke execute on function public.toggle_social_follow(uuid)
  from public, anon, authenticated;
grant execute on function public.toggle_social_follow(uuid) to authenticated;

revoke all on function public.add_social_comment(uuid, text) from public;
revoke execute on function public.add_social_comment(uuid, text)
  from public, anon, authenticated;
grant execute on function public.add_social_comment(uuid, text) to authenticated;

revoke all on function public.remove_social_comment(uuid) from public;
revoke execute on function public.remove_social_comment(uuid)
  from public, anon, authenticated;
grant execute on function public.remove_social_comment(uuid) to authenticated;

revoke all on function public.get_public_social_comments(uuid, uuid, integer) from public;
grant execute on function public.get_public_social_comments(uuid, uuid, integer)
  to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Comentários de catálogo
-- ---------------------------------------------------------------------------
comment on table public.social_follows is
  'Grafo de seguidores por conta autenticada sobre perfis profissionais publicados.';
comment on table public.social_reactions is
  'Reações idempotentes (kind=like) sobre publicações publicadas; contador em social_posts.like_count.';
comment on table public.social_saves is
  'Salvos privados por conta; nenhuma leitura pública ou entre usuários.';
comment on table public.social_comments is
  'Comentários com exclusão lógica auditável; leitura pública apenas via get_public_social_comments.';
comment on function public.get_public_social_comments(uuid, uuid, integer) is
  'Comentários visíveis de post publicado. Projeção mínima; cursor inválido → primeira página; post indisponível → página vazia.';
comment on function public.recalculate_social_post_counters(uuid) is
  'Reconciliação de contadores de engajamento; exclusiva de service_role.';
