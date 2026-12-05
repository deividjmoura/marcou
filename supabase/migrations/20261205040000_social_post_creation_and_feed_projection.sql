-- =============================================================================
-- Migration: 20261205040000_social_post_creation_and_feed_projection.sql
-- Escopo (ALTO-04 + PR #206 + integração com pipeline de mídia #201):
--   1. Estende `social_posts_kind_check` para incluir `'service'` e adiciona
--      `social_posts_service_kind_needs_service`.
--   2. Cria `get_my_social_provider`, `create_social_post`, `get_my_social_posts`
--      e `set_social_post_status` (conciliando tipos de texto publicados direto
--      e tipos com mídia criados como `'draft'` e exigindo mídia inspecionada
--      antes de publicar).
--   3. Atualiza `get_public_social_feed`, `get_public_social_post` e
--      `get_public_social_author` para projetar `serviceId` e `servicePriceCents`
--      (preservando o filtro de bloqueio/mute).
-- =============================================================================

alter table public.social_posts drop constraint if exists social_posts_kind_check;
alter table public.social_posts add constraint social_posts_kind_check
  check (kind in ('result', 'before_after', 'portfolio', 'product', 'news', 'tip', 'service'));

alter table public.social_posts drop constraint if exists social_posts_service_kind_needs_service;
alter table public.social_posts add constraint social_posts_service_kind_needs_service
  check (kind <> 'service' or service_id is not null);

comment on constraint social_posts_service_kind_needs_service on public.social_posts is
  'Publicação do tipo service exige serviço vinculado do próprio prestador (RPC valida ownership).';

-- ---------------------------------------------------------------------------
-- 1. get_my_social_provider
-- ---------------------------------------------------------------------------
create or replace function public.get_my_social_provider()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_provider public.providers;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  select * into v_provider
    from public.providers p
   where p.owner_id = v_user
   order by p.created_at asc
   limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'providerId', v_provider.id,
    'slug', v_provider.slug,
    'displayName', v_provider.display_name,
    'isPublished', v_provider.is_published,
    'services', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', s.id,
          'name', s.name,
          'durationMinutes', s.duration_minutes,
          'priceCents', s.price_cents
        ) order by s.name
      )
      from public.services s
     where s.provider_id = v_provider.id
       and s.is_active
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_my_social_provider() from public;
revoke execute on function public.get_my_social_provider() from public, anon, authenticated;
grant execute on function public.get_my_social_provider() to authenticated;

-- ---------------------------------------------------------------------------
-- 2. create_social_post
--    Tipos sem mídia ('service', 'news', 'tip') nascem publicados; tipos com
--    mídia ('result', 'before_after', 'portfolio', 'product') nascem em 'draft'
--    para receber upload/OCR via `uploadPostMedia` antes de publicar.
-- ---------------------------------------------------------------------------
create or replace function public.create_social_post(
  p_kind text,
  p_caption text,
  p_service_id uuid default null,
  p_category_slug text default null,
  p_product_name text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_provider public.providers;
  v_caption text := btrim(coalesce(p_caption, ''));
  v_kind text := btrim(coalesce(p_kind, ''));
  v_product text := nullif(btrim(coalesce(p_product_name, '')), '');
  v_needs_media boolean;
  v_status text;
  v_post_id uuid;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  select * into v_provider
    from public.providers p
   where p.owner_id = v_user
   order by p.created_at asc
   limit 1;

  if not found then
    raise exception 'perfil profissional não encontrado para esta conta';
  end if;

  if v_kind not in ('result', 'before_after', 'portfolio', 'product', 'news', 'tip', 'service') then
    raise exception 'tipo de publicação não suportado';
  end if;

  if char_length(v_caption) < 12 or char_length(v_caption) > 600 then
    raise exception 'legenda deve ter entre 12 e 600 caracteres';
  end if;

  if v_kind = 'service' and p_service_id is null then
    raise exception 'serviço obrigatório para divulgação de serviço';
  end if;

  if v_kind = 'product' then
    if v_product is null or char_length(v_product) < 2 or char_length(v_product) > 80 then
      raise exception 'nome do produto deve ter entre 2 e 80 caracteres';
    end if;
  else
    v_product := null;
  end if;

  if p_category_slug is not null then
    if not exists (
      select 1 from public.service_categories c
       where c.stable_key = p_category_slug
    ) then
      raise exception 'categoria não encontrada';
    end if;
  end if;

  if p_service_id is not null then
    if not exists (
      select 1 from public.services s
       where s.id = p_service_id
         and s.provider_id = v_provider.id
         and s.is_active
    ) then
      raise exception 'serviço não disponível para vínculo';
    end if;
  end if;

  v_needs_media := v_kind in ('result', 'before_after', 'portfolio', 'product');
  v_status := case when v_needs_media then 'draft' else 'published' end;

  insert into public.social_posts (
    provider_id,
    kind,
    caption,
    status,
    service_id,
    product_name,
    category_slug,
    published_at
  )
  values (
    v_provider.id,
    v_kind,
    v_caption,
    v_status,
    p_service_id,
    v_product,
    p_category_slug,
    case when v_status = 'published' then now() else null end
  )
  returning id into v_post_id;

  return jsonb_build_object('id', v_post_id, 'postId', v_post_id, 'status', v_status);
end;
$$;

revoke all on function public.create_social_post(text, text, uuid, text, text) from public;
revoke execute on function public.create_social_post(text, text, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.create_social_post(text, text, uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. get_my_social_posts
-- ---------------------------------------------------------------------------
create or replace function public.get_my_social_posts(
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
  v_rows jsonb;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', sp.id,
        'kind', sp.kind,
        'caption', sp.caption,
        'status', sp.status,
        'createdAt', sp.created_at,
        'likeCount', sp.like_count,
        'commentCount', sp.comment_count,
        'mediaCount', sp.media_count
      ) order by sp.created_at desc
    ), '[]'::jsonb)
  into v_rows
  from (
    select
      sp.id,
      sp.kind,
      sp.caption,
      sp.status,
      sp.created_at,
      sp.like_count,
      sp.comment_count,
      (select count(*)::int from public.social_post_media m where m.post_id = sp.id) as media_count
    from public.social_posts sp
    join public.providers p on p.id = sp.provider_id
    where p.owner_id = v_user
    order by sp.created_at desc
    limit v_limit
  ) sp;

  return jsonb_build_object('items', v_rows);
end;
$$;

revoke all on function public.get_my_social_posts(integer) from public;
revoke execute on function public.get_my_social_posts(integer) from public, anon, authenticated;
grant execute on function public.get_my_social_posts(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. set_social_post_status
--    Exige mídia inspecionada vinculada antes de publicar tipos com imagem.
-- ---------------------------------------------------------------------------
create or replace function public.set_social_post_status(
  p_post_id uuid,
  p_status text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_provider_id uuid;
  v_current text;
  v_kind text;
  v_media_count integer;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if p_status not in ('draft', 'published', 'archived') then
    raise exception 'status não disponível para o titular';
  end if;

  select sp.provider_id, sp.status, sp.kind
    into v_provider_id, v_current, v_kind
    from public.social_posts sp
    join public.providers p on p.id = sp.provider_id
   where sp.id = p_post_id
     and p.owner_id = v_user
   limit 1;

  if not found then
    raise exception 'publicação não encontrada';
  end if;

  if v_current in ('pending', 'rejected') then
    raise exception 'publicação em moderação não pode ser alterada aqui';
  end if;

  if p_status = 'published' and v_kind in ('result', 'before_after', 'portfolio', 'product') then
    select count(*)::int into v_media_count
      from public.social_post_media m
      join public.social_media_objects o
        on o.storage_path = m.storage_path
       and o.bucket_id = 'service-images'
       and o.post_id = p_post_id
       and o.state = 'attached'
     where m.post_id = p_post_id;

    if v_kind = 'before_after' and v_media_count <> 2 then
      raise exception 'publicação exige duas imagens inspecionadas antes de publicar';
    elsif v_media_count < 1 then
      raise exception 'publicação exige imagem inspecionada antes de publicar';
    end if;
  end if;

  update public.social_posts
     set status = p_status,
         published_at = case
           when p_status = 'published' and published_at is null then now()
           else published_at
         end
   where id = p_post_id;

  return jsonb_build_object('postId', p_post_id, 'status', p_status);
end;
$$;

revoke all on function public.set_social_post_status(uuid, text) from public;
revoke execute on function public.set_social_post_status(uuid, text)
  from public, anon, authenticated;
grant execute on function public.set_social_post_status(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Projeção enriquecida de leitura pública (ALTO-04: serviceId e servicePriceCents)
-- ---------------------------------------------------------------------------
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
      s.id as service_id, s.name as service_name,
      s.duration_minutes as service_duration_minutes, s.price_cents as service_price_cents,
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
          'serviceId', limited.service_id,
          'serviceName', limited.service_name,
          'serviceDurationMinutes', limited.service_duration_minutes,
          'servicePriceCents', limited.service_price_cents,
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
    'servicePriceCents', s.price_cents,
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
        'providerId', v_provider.id,
        'serviceName', s.name, 'serviceDurationMinutes', s.duration_minutes,
        'servicePriceCents', s.price_cents,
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
