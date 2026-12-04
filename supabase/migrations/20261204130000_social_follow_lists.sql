-- Marcou Social — Issue #92: listas de conexões e estado de follow.
-- Evolui a fundação de engajamento (#90, 20261204100000) SEM alterar tabelas:
-- apenas acrescenta funções de leitura com projeção mínima e um único ponto
-- de decisão de autorização de follow (`social_follow_allowed`) para que o
-- bloqueio/suspensão (#103) entre sem ciclos de dependência.
--
-- Privacidade (decisão documentada em docs/SCHEMA-ENGAJAMENTO-SOCIAL.md):
--   * seguir um perfil profissional publicado é um ato público — a lista de
--     seguidores de um provider publicado é projeção pública mínima;
--   * a lista "seguindo" de uma conta é privada do próprio titular
--     (o usuário só enxerga a própria);
--   * contadores de follow são derivados por count(*) na consulta —
--     recontáveis por construção, nunca enviados pelo cliente.

create or replace function public.social_follow_allowed(
  p_follower uuid,
  p_provider uuid
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.providers p
    where p.id = p_provider
      and p.is_published
      and p.owner_id <> p_follower
  );
$$;

-- Ponto único de decisão de follow (publicado + não é o próprio perfil).
-- O bloqueio direcional/suspensão (#103) estende ESTA função — nenhuma RPC
-- de follow precisará ser reescrita, sem ciclo de dependência.
revoke all on function public.social_follow_allowed(uuid, uuid) from public;
revoke execute on function public.social_follow_allowed(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.social_follow_allowed(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- toggle_social_follow passa a derivar a decisão do helper único; o
-- comportamento observável é idêntico ao da #90 (idempotente, contador real).
-- ---------------------------------------------------------------------------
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

  if not public.social_follow_allowed(v_user, p_provider_id) then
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

revoke all on function public.toggle_social_follow(uuid) from public;
revoke execute on function public.toggle_social_follow(uuid)
  from public, anon, authenticated;
grant execute on function public.toggle_social_follow(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Lista pública de seguidores de um provider publicado. Projeção mínima:
-- nome público de exibição, slug do provider do seguidor (quando houver
-- perfil profissional publicado próprio) e instante do follow. Sem userId,
-- e-mail ou telefone. Provider oculto/não publicado → página vazia sem
-- revelar existência. Cursor inválido → primeira página.
-- ---------------------------------------------------------------------------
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
  v_cursor_created_at timestamptz;
  v_cursor_id uuid;
  v_rows jsonb;
  v_has_more boolean;
  v_total integer;
begin
  if not exists (
    select 1 from public.providers p
     where p.id = p_provider_id and p.is_published
  ) then
    return jsonb_build_object(
      'items', '[]'::jsonb, 'hasMore', false, 'followerCount', 0
    );
  end if;

  select count(*) into v_total
    from public.social_follows where provider_id = p_provider_id;

  -- Cursor público opaco: digest md5 de (created_at, follower_id). Nunca
  -- expõe o uuid da conta de autenticação na projeção; cursor inválido ou
  -- adulterado cai na primeira página.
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

-- ---------------------------------------------------------------------------
-- Lista privada "seguindo" do próprio titular (auth.uid() é o ator; nenhum
-- parâmetro de usuário é aceito do cliente). Inclui providers que deixaram
-- de estar publicados com a flag explícita, para a UI poder sinalizar.
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Estado do follow para botões em perfil/cards (#86/#95): following do ator
-- atual (anon → false) e contagem pública de seguidores. Leitura única por
-- página de perfil, sem expor identidades.
-- ---------------------------------------------------------------------------
create or replace function public.get_social_follow_state(p_provider_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_following boolean := false;
  v_count integer;
begin
  if not exists (
    select 1 from public.providers p
     where p.id = p_provider_id and p.is_published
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

-- ---------------------------------------------------------------------------
-- Grants: revoke amplo primeiro, concessão mínima depois.
-- ---------------------------------------------------------------------------
revoke all on function public.get_public_provider_followers(uuid, text, integer) from public;
grant execute on function public.get_public_provider_followers(uuid, text, integer)
  to anon, authenticated, service_role;

revoke all on function public.get_account_following(uuid, integer) from public;
revoke execute on function public.get_account_following(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.get_account_following(uuid, integer) to authenticated;

revoke all on function public.get_social_follow_state(uuid) from public;
grant execute on function public.get_social_follow_state(uuid)
  to anon, authenticated, service_role;

comment on function public.social_follow_allowed(uuid, uuid) is
  'Ponto único de decisão de follow (perfil publicado e não próprio); #103 estende aqui o bloqueio/suspensão.';
comment on function public.get_public_provider_followers(uuid, text, integer) is
  'Seguidores de provider publicado. Projeção mínima sem uuid de conta (cursor opaco); provider oculto → página vazia; cursor inválido → primeira página.';
comment on function public.get_account_following(uuid, integer) is
  'Lista privada "seguindo" do próprio titular; ator sempre auth.uid().';
comment on function public.get_social_follow_state(uuid) is
  'Estado de follow (ator atual) e contagem pública para botões em perfil/cards.';
