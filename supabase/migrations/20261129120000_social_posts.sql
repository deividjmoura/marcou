-- Marcou Social — fundação de publicações e mídia.
-- Aditivo e reversível: nenhuma tabela existente é alterada.
-- Base: docs/PROPOSTA-SCHEMA-SOCIAL.md (com correção category_slug → stable_key).

create table public.social_posts (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.providers (id) on delete cascade,
  kind text not null
    check (kind in ('result', 'before_after', 'portfolio', 'product', 'news', 'tip')),
  caption text not null
    check (char_length(btrim(caption)) between 12 and 600),
  status text not null default 'draft'
    check (status in ('draft', 'pending', 'published', 'rejected', 'archived')),
  service_id uuid references public.services (id) on delete set null,
  product_name text
    check (product_name is null or char_length(btrim(product_name)) between 2 and 80),
  category_slug text
    references public.service_categories (stable_key) on delete set null,
  rejection_reason text
    check (
      rejection_reason is null
      or char_length(btrim(rejection_reason)) between 8 and 300
    ),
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

create table public.social_post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.social_posts (id) on delete cascade,
  position smallint not null check (position between 0 and 3),
  storage_path text not null
    check (char_length(storage_path) between 8 and 300),
  role text not null default 'single'
    check (role in ('single', 'before', 'after')),
  aspect text not null
    check (aspect in ('portrait', 'square', 'landscape')),
  alt_text text not null
    check (char_length(btrim(alt_text)) between 6 and 160),
  width integer check (width is null or width between 240 and 4000),
  height integer check (height is null or height between 240 and 4000),
  created_at timestamptz not null default now(),
  unique (post_id, position)
);

create unique index social_post_media_role_unique
  on public.social_post_media (post_id, role)
  where role in ('before', 'after');

create index social_post_media_post_idx
  on public.social_post_media (post_id, position);

create or replace function public.enforce_social_media_shape()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_post_id uuid;
  total integer;
  befores integer;
  afters integer;
begin
  v_post_id := coalesce(new.post_id, old.post_id);

  select
    count(*),
    count(*) filter (where role = 'before'),
    count(*) filter (where role = 'after')
  into total, befores, afters
  from public.social_post_media
  where post_id = v_post_id;

  if total > 4 then
    raise exception 'social_post_media: máximo de 4 mídias por publicação';
  end if;

  if befores > 1 or afters > 1 then
    raise exception 'social_post_media: no máximo uma mídia por papel';
  end if;

  -- Par completo deve ser exatamente 2 (sem single junto). Estado incompleto
  -- (só before ou só after) é permitido durante a montagem do post.
  if befores = 1 and afters = 1 and total <> 2 then
    raise exception 'social_post_media: antes-e-depois exige exatamente 2 mídias';
  end if;

  if (befores = 1 and afters = 0 and total > 1)
     or (afters = 1 and befores = 0 and total > 1) then
    raise exception 'social_post_media: antes-e-depois exige exatamente 2 mídias';
  end if;

  return coalesce(new, old);
end;
$$;

create trigger social_post_media_shape
  after insert or update or delete on public.social_post_media
  for each row
  execute function public.enforce_social_media_shape();

revoke all on function public.enforce_social_media_shape() from public;
revoke execute on function public.enforce_social_media_shape() from public, anon, authenticated;

alter table public.social_posts enable row level security;
alter table public.social_post_media enable row level security;

create policy social_posts_owner_select
  on public.social_posts for select to authenticated
  using (
    exists (
      select 1 from public.providers p
      where p.id = social_posts.provider_id and p.owner_id = (select auth.uid())
    )
  );

create policy social_posts_owner_insert
  on public.social_posts for insert to authenticated
  with check (
    exists (
      select 1 from public.providers p
      where p.id = provider_id and p.owner_id = (select auth.uid())
    )
  );

create policy social_posts_owner_update
  on public.social_posts for update to authenticated
  using (
    exists (
      select 1 from public.providers p
      where p.id = social_posts.provider_id and p.owner_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.providers p
      where p.id = provider_id and p.owner_id = (select auth.uid())
    )
  );

create policy social_posts_owner_delete
  on public.social_posts for delete to authenticated
  using (
    exists (
      select 1 from public.providers p
      where p.id = social_posts.provider_id and p.owner_id = (select auth.uid())
    )
  );

create policy social_post_media_owner_select
  on public.social_post_media for select to authenticated
  using (
    exists (
      select 1 from public.social_posts sp
      join public.providers p on p.id = sp.provider_id
      where sp.id = social_post_media.post_id and p.owner_id = (select auth.uid())
    )
  );

create policy social_post_media_owner_insert
  on public.social_post_media for insert to authenticated
  with check (
    exists (
      select 1 from public.social_posts sp
      join public.providers p on p.id = sp.provider_id
      where sp.id = post_id and p.owner_id = (select auth.uid())
    )
  );

create policy social_post_media_owner_update
  on public.social_post_media for update to authenticated
  using (
    exists (
      select 1 from public.social_posts sp
      join public.providers p on p.id = sp.provider_id
      where sp.id = social_post_media.post_id and p.owner_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.social_posts sp
      join public.providers p on p.id = sp.provider_id
      where sp.id = post_id and p.owner_id = (select auth.uid())
    )
  );

create policy social_post_media_owner_delete
  on public.social_post_media for delete to authenticated
  using (
    exists (
      select 1 from public.social_posts sp
      join public.providers p on p.id = sp.provider_id
      where sp.id = social_post_media.post_id and p.owner_id = (select auth.uid())
    )
  );

revoke all on table public.social_posts from public, anon, authenticated;
revoke all on table public.social_post_media from public, anon, authenticated;
grant select, insert, update, delete on table public.social_posts to authenticated;
grant select, insert, update, delete on table public.social_post_media to authenticated;
grant all on table public.social_posts to service_role;
grant all on table public.social_post_media to service_role;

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
          'serviceName', limited.service_name, 'serviceDurationMinutes', limited.service_duration_minutes,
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
  to anon, authenticated, service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'social-media', 'social-media', false, 8388608,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update set
  name = excluded.name, public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy social_media_owner_insert
  on storage.objects for insert to authenticated
  with check (
    storage.objects.bucket_id = 'social-media'
    and (storage.foldername(storage.objects.name))[1] = 'social'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] ~* '^[0-9a-f-]{36}$'
    and storage.filename(storage.objects.name) ~*
      '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1 from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  );

create policy social_media_owner_update
  on storage.objects for update to authenticated
  using (
    storage.objects.bucket_id = 'social-media'
    and (storage.foldername(storage.objects.name))[1] = 'social'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and exists (
      select 1 from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  )
  with check (
    storage.objects.bucket_id = 'social-media'
    and (storage.foldername(storage.objects.name))[1] = 'social'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and exists (
      select 1 from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  );

create policy social_media_owner_delete
  on storage.objects for delete to authenticated
  using (
    storage.objects.bucket_id = 'social-media'
    and (storage.foldername(storage.objects.name))[1] = 'social'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and exists (
      select 1 from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  );

comment on table public.social_posts is
  'Publicações do Marcou Social. Leitura pública apenas via get_public_social_feed.';
comment on table public.social_post_media is
  'Mídia de publicações sociais. storage_path nunca exposto na RPC pública.';
comment on function public.get_public_social_feed(uuid, text, integer) is
  'Feed público de publicações publicadas. Projeção mínima; cursor inválido → topo; limit 1–24.';
