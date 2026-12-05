-- Marcou Social — Enforcement completo de bloqueio bidirecional (ALTO-01, preserva #198).
--
-- Fecha os pontos onde contas bloqueadas ainda conseguiam interagir ou aparecer
-- nas projeções autenticadas:
--   1. `social_post_is_engageable` passa a negar engajamento (curtir, salvar,
--      comentar, ler comentários) quando houver bloqueio em qualquer direção
--      entre `auth.uid()` e o titular do provider da publicação;
--   2. políticas RLS `AS RESTRICTIVE` em `social_follows` (INSERT) e
--      `social_reactions`/`social_saves`/`social_comments` (INSERT) bloqueiam
--      escrita direta pelo cliente PostgREST caso alguém contorne as RPCs;
--   3. `toggle_social_block` encerra vínculos existentes em `social_follows`
--      nas duas direções no momento em que o bloqueio é ativado;
--   4. `get_public_social_comments`, `get_public_provider_followers`,
--      `get_social_follow_state` e `get_account_following` filtram contas
--      bloqueadas para espectadores autenticados.

-- ---------------------------------------------------------------------------
-- 1. Engajamento em post: nega pares bloqueados para espectadores autenticados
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
       and (
         (select auth.uid()) is null
         or p.owner_id is null
         or not public.social_accounts_blocked((select auth.uid()), p.owner_id)
       )
  );
$$;

revoke all on function public.social_post_is_engageable(uuid) from public;
revoke execute on function public.social_post_is_engageable(uuid)
  from public, anon, authenticated;
grant execute on function public.social_post_is_engageable(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Políticas RESTRICTIVE: defesa em profundidade para INSERT direto via RLS
-- ---------------------------------------------------------------------------
drop policy if exists social_follows_not_blocked_insert on public.social_follows;
create policy social_follows_not_blocked_insert
  on public.social_follows
  as restrictive
  for insert
  to authenticated
  with check (
    follower_id = (select auth.uid())
    and public.social_follow_allowed((select auth.uid()), provider_id)
  );

drop policy if exists social_reactions_not_blocked_insert on public.social_reactions;
create policy social_reactions_not_blocked_insert
  on public.social_reactions
  as restrictive
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and public.social_post_is_engageable(post_id)
  );

drop policy if exists social_saves_not_blocked_insert on public.social_saves;
create policy social_saves_not_blocked_insert
  on public.social_saves
  as restrictive
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and public.social_post_is_engageable(post_id)
  );

drop policy if exists social_comments_not_blocked_insert on public.social_comments;
create policy social_comments_not_blocked_insert
  on public.social_comments
  as restrictive
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and public.social_post_is_engageable(post_id)
  );

-- ---------------------------------------------------------------------------
-- 3. toggle_social_block: ao ativar bloqueio, desfaz follows bilaterais
-- ---------------------------------------------------------------------------
create or replace function public.toggle_social_block(p_blocked_account uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_blocked boolean;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if p_blocked_account is null or p_blocked_account = v_user then
    raise exception 'não é possível bloquear a própria conta';
  end if;

  if not exists (
    select 1 from auth.users u where u.id = p_blocked_account
  ) then
    raise exception 'conta não encontrada';
  end if;

  delete from public.social_blocks
   where blocker_id = v_user and blocked_id = p_blocked_account;

  if not found then
    insert into public.social_blocks (blocker_id, blocked_id)
    values (v_user, p_blocked_account)
    on conflict (blocker_id, blocked_id) do nothing;

    -- Remove follows existentes em ambas as direções entre as duas contas.
    delete from public.social_follows sf
     using public.providers p
     where sf.provider_id = p.id
       and (
         (sf.follower_id = v_user and p.owner_id = p_blocked_account)
         or (sf.follower_id = p_blocked_account and p.owner_id = v_user)
       );
  end if;

  select exists (
    select 1 from public.social_blocks
     where blocker_id = v_user and blocked_id = p_blocked_account
  ) into v_blocked;

  return jsonb_build_object('blocked', v_blocked);
end;
$$;

revoke all on function public.toggle_social_block(uuid) from public;
revoke execute on function public.toggle_social_block(uuid)
  from public, anon, authenticated;
grant execute on function public.toggle_social_block(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Leituras públicas/autenticadas com filtro de bloqueio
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
  v_viewer uuid := (select auth.uid());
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
      pr.display_name as author_name,
      (v_viewer is not null and c.user_id = v_viewer) as is_mine
    from public.social_comments c
    join public.profiles pr on pr.id = c.user_id
    where c.post_id = p_post_id
      and c.status = 'visible'
      and (
        v_viewer is null
        or not public.social_accounts_blocked(v_viewer, c.user_id)
      )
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
          'authorName', limited.author_name,
          'mine', limited.is_mine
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

revoke all on function public.get_public_social_comments(uuid, uuid, integer) from public;
grant execute on function public.get_public_social_comments(uuid, uuid, integer)
  to anon, authenticated;

create or replace function public.get_public_provider_followers(
  p_provider_id uuid,
  p_cursor text default null,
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
  v_viewer uuid := (select auth.uid());
  v_owner uuid;
  v_cursor_created_at timestamptz;
  v_cursor_id uuid;
  v_rows jsonb;
  v_has_more boolean;
  v_total integer;
begin
  select p.owner_id into v_owner
    from public.providers p
   where p.id = p_provider_id and p.is_published;

  if not found or (
    v_viewer is not null
    and v_owner is not null
    and public.social_accounts_blocked(v_viewer, v_owner)
  ) then
    return jsonb_build_object(
      'items', '[]'::jsonb, 'hasMore', false, 'followerCount', 0
    );
  end if;

  select count(*) into v_total
    from public.social_follows f
   where f.provider_id = p_provider_id
     and (
       v_viewer is null
       or not public.social_accounts_blocked(v_viewer, f.follower_id)
     );

  if p_cursor is not null then
    select f.created_at, f.follower_id
      into v_cursor_created_at, v_cursor_id
      from public.social_follows f
     where f.provider_id = p_provider_id
       and md5(concat(f.created_at::text, '|', f.follower_id::text)) = p_cursor;
  end if;

  with page as (
    select
      f.created_at,
      f.follower_id,
      md5(concat(f.created_at::text, '|', f.follower_id::text)) as cursor_token,
      coalesce(fp.display_name, pr.display_name) as display_name,
      fp.slug as provider_slug,
      fp.avatar_path as avatar_path
    from public.social_follows f
    join public.profiles pr on pr.id = f.follower_id
    left join public.providers fp
      on fp.owner_id = f.follower_id and fp.is_published
    where f.provider_id = p_provider_id
      and (
        v_viewer is null
        or not public.social_accounts_blocked(v_viewer, f.follower_id)
      )
      and (
        v_cursor_created_at is null
        or (f.created_at, f.follower_id) < (v_cursor_created_at, v_cursor_id)
      )
    order by f.created_at desc, f.follower_id desc
    limit v_limit + 1
  ),
  limited as (select * from page limit v_limit)
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'displayName', limited.display_name,
          'providerSlug', limited.provider_slug,
          'avatarPath', limited.avatar_path,
          'followedAt', limited.created_at,
          'cursor', limited.cursor_token
        ) order by limited.created_at desc, limited.follower_id desc
      ), '[]'::jsonb),
    (select count(*) > v_limit from page)
  into v_rows, v_has_more
  from limited;

  return jsonb_build_object(
    'items', coalesce(v_rows, '[]'::jsonb),
    'hasMore', coalesce(v_has_more, false),
    'followerCount', coalesce(v_total, 0)
  );
end;
$$;

revoke all on function public.get_public_provider_followers(uuid, text, integer) from public;
grant execute on function public.get_public_provider_followers(uuid, text, integer)
  to anon, authenticated, service_role;

create or replace function public.get_account_following(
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
  v_user uuid := (select auth.uid());
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
  v_cursor_created_at timestamptz;
  v_cursor_id uuid;
  v_rows jsonb;
  v_has_more boolean;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if p_cursor is not null then
    select f.created_at, f.provider_id
      into v_cursor_created_at, v_cursor_id
      from public.social_follows f
     where f.provider_id = p_cursor
       and f.follower_id = v_user;
  end if;

  with page as (
    select
      f.provider_id,
      f.created_at,
      p.slug,
      p.display_name,
      p.avatar_path,
      p.is_published
    from public.social_follows f
    join public.providers p on p.id = f.provider_id
    where f.follower_id = v_user
      and (
        p.owner_id is null
        or not public.social_accounts_blocked(v_user, p.owner_id)
      )
      and (
        v_cursor_created_at is null
        or (f.created_at, f.provider_id) < (v_cursor_created_at, v_cursor_id)
      )
    order by f.created_at desc, f.provider_id desc
    limit v_limit + 1
  ),
  limited as (select * from page limit v_limit)
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'providerId', limited.provider_id,
          'slug', limited.slug,
          'displayName', limited.display_name,
          'avatarPath', limited.avatar_path,
          'isPublished', limited.is_published,
          'followedAt', limited.created_at
        ) order by limited.created_at desc, limited.provider_id desc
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

revoke all on function public.get_account_following(uuid, integer) from public;
revoke execute on function public.get_account_following(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.get_account_following(uuid, integer) to authenticated;

create or replace function public.get_social_follow_state(p_provider_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_owner uuid;
  v_following boolean := false;
  v_count integer;
begin
  select p.owner_id into v_owner
    from public.providers p
   where p.id = p_provider_id and p.is_published;

  if not found or (
    v_user is not null
    and v_owner is not null
    and public.social_accounts_blocked(v_user, v_owner)
  ) then
    return jsonb_build_object('following', false, 'followerCount', 0);
  end if;

  select count(*) into v_count
    from public.social_follows where provider_id = p_provider_id;

  if v_user is not null then
    select exists (
      select 1 from public.social_follows
       where provider_id = p_provider_id and follower_id = v_user
    ) into v_following;
  end if;

  return jsonb_build_object(
    'following', v_following,
    'followerCount', coalesce(v_count, 0)
  );
end;
$$;

revoke all on function public.get_social_follow_state(uuid) from public;
grant execute on function public.get_social_follow_state(uuid)
  to anon, authenticated, service_role;
