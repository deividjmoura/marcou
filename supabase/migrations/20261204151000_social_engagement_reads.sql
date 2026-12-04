-- Marcou Social — Issue #93: leituras de engajamento para a UI real.
-- Evolui a fundação (#90), listas (#92) e segurança (#103) SEM alterar tabelas:
--   1. get_public_social_feed volta à assinatura de 3 argumentos (viewer vem de
--      auth.uid() dentro da função — nenhuma identidade aceita do cliente) e
--      projeta likeCount/commentCount (contadores transacionais recontáveis);
--   2. RPC get_public_social_post: detalhe único com a mesma projeção mínima
--      (feed e autor não bastam: o detalhe precisa de um post por id);
--   3. RPC get_public_social_author: perfil social publicado por slug com a
--      lista de posts publicados.
-- Bloqueio (#103) vale nas três leituras (par bloqueado não revela conteúdo);
-- mute continua restrito ao feed (visita direta é navegação deliberada).
-- Anon continua com leitura pública completa; autenticado recebe estado do
-- espectador via RLS direta (social_reactions/social_saves) e RPCs de follow.
-- Aditivo e reversível: rollback = rederivar conforme #90/#92/#103.

-- ---------------------------------------------------------------------------
-- 1. Feed: 3 argumentos, viewer interno, contadores projetados
-- ---------------------------------------------------------------------------
drop function if exists public.get_public_social_feed(uuid, text, integer, uuid);

create or replace function public.get_public_social_feed(
  p_cursor uuid default null,
  p_category text default null,
  p_limit integer default 12
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_limit integer;
  v_viewer uuid := (select auth.uid());
  v_cursor_published_at timestamptz;
  v_cursor_id uuid;
  v_rows jsonb;
  v_has_more boolean;
begin
  v_limit := greatest(1, least(coalesce(p_limit, 12), 24));
  v_cursor_published_at := null;
  v_cursor_id := null;
  if p_cursor is not null then
    select sp.published_at, sp.id
      into v_cursor_published_at, v_cursor_id
      from public.social_posts sp
     where sp.id = p_cursor and sp.status = 'published';
  end if;

  with page as (
    select
      sp.id, sp.kind, sp.caption, sp.published_at, sp.product_name, sp.category_slug,
      sp.like_count, sp.comment_count,
      p.id as author_provider_id,
      p.slug as author_slug, p.display_name as author_name, p.avatar_path as author_avatar_path,
      s.name as service_name, s.duration_minutes as service_duration_minutes,
      (
        select coalesce(
          jsonb_agg(
            jsonb_build_object(
              'id', m.id, 'position', m.position, 'role', m.role,
              'aspect', m.aspect, 'alt', m.alt_text, 'width', m.width, 'height', m.height
            ) order by m.position
          ), '[]'::jsonb)
        from public.social_post_media m where m.post_id = sp.id
      ) as media
    from public.social_posts sp
    join public.providers p on p.id = sp.provider_id and p.is_published
    left join public.services s on s.id = sp.service_id and s.is_active
    where sp.status = 'published'
      and (p_category is null or sp.category_slug = p_category)
      and (
        v_cursor_published_at is null
        or (sp.published_at, sp.id) < (v_cursor_published_at, v_cursor_id)
      )
      and (
        v_viewer is null
        or (
          not public.social_accounts_blocked(v_viewer, p.owner_id)
          and not exists (
            select 1 from public.social_mutes m
             where m.muter_id = v_viewer and m.muted_id = p.owner_id
          )
        )
      )
    order by sp.published_at desc, sp.id desc
    limit v_limit + 1
  ),
  limited as (select * from page limit v_limit)
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', limited.id, 'kind', limited.kind, 'caption', limited.caption,
          'createdAt', limited.published_at, 'productName', limited.product_name,
          'categorySlug', limited.category_slug, 'authorSlug', limited.author_slug,
          'authorName', limited.author_name, 'authorAvatarPath', limited.author_avatar_path,
          'providerId', limited.author_provider_id,
          'serviceName', limited.service_name, 'serviceDurationMinutes', limited.service_duration_minutes,
          'likeCount', limited.like_count, 'commentCount', limited.comment_count,
          'media', limited.media
        ) order by limited.published_at desc, limited.id desc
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

revoke all on function public.get_public_social_feed(uuid, text, integer) from public;
grant execute on function public.get_public_social_feed(uuid, text, integer)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Detalhe por id: mesma projeção mínima; par bloqueado → null (não revela)
-- ---------------------------------------------------------------------------
create or replace function public.get_public_social_post(
  p_post_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_viewer uuid := (select auth.uid());
  v_item jsonb;
begin
  if p_post_id is null then
    return null;
  end if;

  select jsonb_build_object(
    'id', sp.id, 'kind', sp.kind, 'caption', sp.caption,
    'createdAt', sp.published_at, 'productName', sp.product_name,
    'categorySlug', sp.category_slug, 'authorSlug', p.slug,
    'authorName', p.display_name, 'authorAvatarPath', p.avatar_path,
    'serviceName', s.name, 'serviceDurationMinutes', s.duration_minutes,
    'serviceId', s.id, 'providerId', p.id,
    'likeCount', sp.like_count, 'commentCount', sp.comment_count,
    'media', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', m.id, 'position', m.position, 'role', m.role,
          'aspect', m.aspect, 'alt', m.alt_text, 'width', m.width, 'height', m.height
        ) order by m.position
      )
      from public.social_post_media m where m.post_id = sp.id
    ), '[]'::jsonb)
  )
  into v_item
  from public.social_posts sp
  join public.providers p on p.id = sp.provider_id and p.is_published
  left join public.services s on s.id = sp.service_id and s.is_active
  where sp.id = p_post_id
    and sp.status = 'published'
    and (
      v_viewer is null
      or not public.social_accounts_blocked(v_viewer, p.owner_id)
    );

  return v_item;
end;
$$;

revoke all on function public.get_public_social_post(uuid) from public;
revoke execute on function public.get_public_social_post(uuid)
  from public, anon, authenticated;
grant execute on function public.get_public_social_post(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Perfil social publicado por slug: projeção mínima + posts publicados
-- ---------------------------------------------------------------------------
create or replace function public.get_public_social_author(
  p_slug text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_viewer uuid := (select auth.uid());
  v_provider public.providers;
  v_author jsonb;
  v_posts jsonb;
begin
  if p_slug is null or btrim(p_slug) = '' then
    return null;
  end if;

  select * into v_provider
    from public.providers p
   where p.slug = p_slug
     and p.is_published
     and (
       v_viewer is null
       or not public.social_accounts_blocked(v_viewer, p.owner_id)
     )
   limit 1;

  if not found then
    return null;
  end if;

  select jsonb_build_object(
    'providerId', v_provider.id,
    'slug', v_provider.slug,
    'displayName', v_provider.display_name,
    'avatarPath', v_provider.avatar_path,
    'categorySlug', coalesce((
      select sp.category_slug
        from public.social_posts sp
       where sp.provider_id = v_provider.id
         and sp.status = 'published'
         and sp.category_slug is not null
       order by sp.published_at desc
       limit 1
    ), 'servicos-gerais')
  ) into v_author;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', sp.id, 'kind', sp.kind, 'caption', sp.caption,
        'createdAt', sp.published_at, 'productName', sp.product_name,
        'categorySlug', sp.category_slug, 'authorSlug', v_provider.slug,
        'authorName', v_provider.display_name, 'authorAvatarPath', v_provider.avatar_path,
        'serviceName', s.name, 'serviceDurationMinutes', s.duration_minutes,
        'serviceId', s.id,
        'likeCount', sp.like_count, 'commentCount', sp.comment_count,
        'media', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'id', m.id, 'position', m.position, 'role', m.role,
              'aspect', m.aspect, 'alt', m.alt_text, 'width', m.width, 'height', m.height
            ) order by m.position
          )
          from public.social_post_media m where m.post_id = sp.id
        ), '[]'::jsonb)
      ) order by sp.published_at desc, sp.id desc
    ), '[]'::jsonb)
  into v_posts
  from public.social_posts sp
  left join public.services s on s.id = sp.service_id and s.is_active
  where sp.provider_id = v_provider.id
    and sp.status = 'published';

  return jsonb_build_object('author', v_author, 'posts', v_posts);
end;
$$;

revoke all on function public.get_public_social_author(text) from public;
revoke execute on function public.get_public_social_author(text)
  from public, anon, authenticated;
grant execute on function public.get_public_social_author(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Comentários com marcação `mine` (espectador identifica os próprios na UI
--    sem expor userId — a autorização de remoção continua no banco).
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

  return jsonb_build_object('items', coalesce(v_rows, '[]'::jsonb), 'hasMore', coalesce(v_has_more, false));
end;
$$;

revoke all on function public.get_public_social_comments(uuid, uuid, integer) from public;
grant execute on function public.get_public_social_comments(uuid, uuid, integer)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Block/mute por perfil profissional: o cliente nunca envia uuid de conta
--    (princípio da #92) — a RPC resolve o titular internamente e delega.
-- ---------------------------------------------------------------------------
create or replace function public.toggle_social_block_for_provider(
  p_provider_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_owner uuid;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if p_provider_id is null then
    raise exception 'perfil não encontrado';
  end if;

  select owner_id into v_owner
    from public.providers
   where id = p_provider_id
   limit 1;

  if v_owner is null then
    raise exception 'perfil não encontrado';
  end if;

  return public.toggle_social_block(v_owner);
end;
$$;

revoke all on function public.toggle_social_block_for_provider(uuid) from public;
revoke execute on function public.toggle_social_block_for_provider(uuid)
  from public, anon, authenticated;
grant execute on function public.toggle_social_block_for_provider(uuid) to authenticated;

create or replace function public.set_social_mute_for_provider(
  p_provider_id uuid,
  p_muted boolean default true
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_owner uuid;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if p_provider_id is null then
    raise exception 'perfil não encontrado';
  end if;

  select owner_id into v_owner
    from public.providers
   where id = p_provider_id
   limit 1;

  if v_owner is null then
    raise exception 'perfil não encontrado';
  end if;

  return public.set_social_mute(v_owner, p_muted);
end;
$$;

revoke all on function public.set_social_mute_for_provider(uuid, boolean) from public;
revoke execute on function public.set_social_mute_for_provider(uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.set_social_mute_for_provider(uuid, boolean) to authenticated;
