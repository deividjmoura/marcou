-- =============================================================================
-- Migration: 20261205030000_social_media_pipeline.sql
-- Escopo (ALTO-02 / PR #201 / #84 Frente B / #104):
--   - Fecha escrita direta pelo navegador em `social_post_media` e `social-media`.
--   - Cria o ledger interno `social_media_objects` (leases de upload e tombstones
--     de reconciliação) sem PII ou texto de OCR.
--   - Cria RPCs exclusivas de `service_role` para reserva/vínculo/limpeza/GC e
--     resolução de mídia publicada inspecionada.
-- =============================================================================

create table public.social_media_objects (
  bucket_id text not null check (bucket_id in ('service-images', 'social-media')),
  storage_path text not null,
  post_id uuid references public.social_posts(id) on delete set null,
  state text not null check (state in ('staging', 'attached', 'deleting')),
  created_at timestamptz not null default now(),
  primary key (bucket_id, storage_path)
);

create index social_media_objects_leases_idx
  on public.social_media_objects(post_id, created_at)
  where state = 'staging';

create index social_post_media_storage_path_idx
  on public.social_post_media(storage_path);

alter table public.social_media_objects enable row level security;
revoke all on public.social_media_objects from public, anon, authenticated;
grant all on public.social_media_objects to service_role;

comment on table public.social_media_objects is
  'Server-only upload leases and persistent deletion fences; no OCR text or PII.';

-- Nenhum navegador pode forjar referência inspecionada ou gravar pelo bucket legado.
revoke insert, update, delete on public.social_post_media from authenticated;
drop policy if exists social_media_owner_insert on storage.objects;
drop policy if exists social_media_owner_update on storage.objects;
drop policy if exists social_media_owner_delete on storage.objects;

create or replace function public.reserve_social_media(
  p_actor uuid,
  p_post uuid,
  p_count integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_provider uuid;
  v_paths jsonb := '[]';
  v_path text;
  i integer;
begin
  select sp.provider_id into v_provider
    from public.social_posts sp
    join public.providers p on p.id = sp.provider_id
   where sp.id = p_post
     and p.owner_id = p_actor
     and sp.status = 'draft'
     for update of sp;

  if v_provider is null then
    raise exception 'media_forbidden';
  end if;

  if p_count is null or p_count not between 1 and 4 then
    raise exception 'media_count';
  end if;

  if exists (
    select 1 from public.social_posts
     where id = p_post and kind = 'before_after'
  ) and p_count <> 2 then
    raise exception 'media_shape';
  end if;

  if (
    select count(*)
      from public.social_media_objects
     where post_id = p_post
       and state = 'staging'
       and created_at > now() - interval '1 hour'
  ) + p_count > 4 then
    raise exception 'media_busy';
  end if;

  for i in 1..p_count loop
    v_path := 'providers/' || v_provider || '/posts/' || p_post || '/' || gen_random_uuid() || '.webp';
    insert into public.social_media_objects
    values ('service-images', v_path, p_post, 'staging', now());
    v_paths := v_paths || jsonb_build_array(v_path);
  end loop;

  return v_paths;
end;
$$;

revoke all on function public.reserve_social_media(uuid, uuid, integer) from public;
revoke execute on function public.reserve_social_media(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.reserve_social_media(uuid, uuid, integer) to service_role;

create or replace function public.attach_social_media(
  p_actor uuid,
  p_post uuid,
  p_media jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_provider uuid;
  v_kind text;
  v_item jsonb;
  v_state text;
  v_old jsonb;
  i integer := 0;
begin
  select sp.provider_id, sp.kind into v_provider, v_kind
    from public.social_posts sp
    join public.providers p on p.id = sp.provider_id
   where sp.id = p_post
     and p.owner_id = p_actor
     and sp.status = 'draft'
     for update of sp;

  if v_provider is null then
    raise exception 'media_forbidden';
  end if;

  if jsonb_typeof(p_media) is distinct from 'array'
     or jsonb_array_length(p_media) not between 1 and 4 then
    raise exception 'media_count';
  end if;

  if v_kind = 'before_after' and jsonb_array_length(p_media) <> 2 then
    raise exception 'media_shape';
  end if;

  for v_item in
    select value from jsonb_array_elements(p_media) order by value->>'path'
  loop
    perform pg_advisory_xact_lock(hashtextextended(v_item->>'path', 84));
    select state into v_state
      from public.social_media_objects
     where bucket_id = 'service-images'
       and storage_path = v_item->>'path'
       and post_id = p_post
       and created_at > now() - interval '1 hour'
       for update;

    if v_state is distinct from 'staging' then
      raise exception 'media_lease_invalid';
    end if;

    if (v_item->>'path') not like 'providers/' || v_provider || '/posts/' || p_post || '/%' then
      raise exception 'media_path';
    end if;

    if jsonb_typeof(v_item->'width') is distinct from 'number'
       or jsonb_typeof(v_item->'height') is distinct from 'number' then
      raise exception 'media_dimensions';
    end if;

    if (v_item->>'width')::int not between 240 and 2400
       or (v_item->>'height')::int not between 240 and 2400 then
      raise exception 'media_dimensions';
    end if;
  end loop;

  select coalesce(jsonb_agg(storage_path), '[]') into v_old
    from public.social_post_media
   where post_id = p_post;

  delete from public.social_post_media where post_id = p_post;

  for v_item in select value from jsonb_array_elements(p_media) loop
    insert into public.social_post_media(
      post_id, position, storage_path, role, aspect, alt_text, width, height
    )
    values (
      p_post,
      i,
      v_item->>'path',
      case
        when v_kind <> 'before_after' then 'single'
        when i = 0 then 'before'
        else 'after'
      end,
      v_item->>'aspect',
      v_item->>'alt',
      (v_item->>'width')::int,
      (v_item->>'height')::int
    );
    update public.social_media_objects
       set state = 'attached'
     where bucket_id = 'service-images'
       and storage_path = v_item->>'path';
    i := i + 1;
  end loop;

  return v_old;
end;
$$;

revoke all on function public.attach_social_media(uuid, uuid, jsonb) from public;
revoke execute on function public.attach_social_media(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.attach_social_media(uuid, uuid, jsonb) to service_role;

create or replace function public.clear_social_media(
  p_actor uuid,
  p_post uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform 1
     from public.social_posts sp
     join public.providers p on p.id = sp.provider_id
    where sp.id = p_post
      and p.owner_id = p_actor
      and sp.status = 'draft'
      for update of sp;

  if not found then
    raise exception 'media_forbidden';
  end if;

  delete from public.social_post_media where post_id = p_post;
end;
$$;

revoke all on function public.clear_social_media(uuid, uuid) from public;
revoke execute on function public.clear_social_media(uuid, uuid) from public, anon, authenticated;
grant execute on function public.clear_social_media(uuid, uuid) to service_role;

create or replace function public.fence_social_media_deletion()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.storage_path, 84));
  if exists (
    select 1 from public.social_media_objects
     where storage_path = new.storage_path and state = 'deleting'
  ) then
    raise exception 'media_deleting';
  end if;
  return new;
end;
$$;

revoke all on function public.fence_social_media_deletion() from public;
revoke execute on function public.fence_social_media_deletion() from public, anon, authenticated, service_role;

create trigger social_media_deletion_fence
  before insert or update on public.social_post_media
  for each row execute function public.fence_social_media_deletion();

create or replace function public.claim_social_media_orphans(
  p_limit integer default 100
)
returns table(bucket_id text, storage_path text)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  obj record;
begin
  for obj in
    select o.bucket_id, o.name
      from storage.objects o
     where o.created_at < now() - interval '24 hours'
       and (
         (o.bucket_id = 'service-images' and o.name ~ '^providers/[0-9a-f-]{36}/posts/[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$')
         or (o.bucket_id = 'social-media' and o.name ~ '^social/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)$')
       )
       and not exists (
         select 1
           from public.social_post_media m
           join public.social_posts sp on sp.id = m.post_id
          where m.storage_path = o.name
       )
     order by o.created_at, o.name
     limit greatest(1, least(coalesce(p_limit, 100), 100))
  loop
    perform pg_advisory_xact_lock(hashtextextended(obj.name, 84));
    if exists (select 1 from public.social_post_media m where m.storage_path = obj.name) then
      continue;
    end if;

    insert into public.social_media_objects as ledger(bucket_id, storage_path, state)
    values (obj.bucket_id, obj.name, 'deleting')
    on conflict on constraint social_media_objects_pkey do update
       set state = 'deleting'
     where ledger.created_at < now() - interval '24 hours'
        or ledger.state = 'deleting';

    if found then
      bucket_id := obj.bucket_id;
      storage_path := obj.name;
      return next;
    end if;
  end loop;
end;
$$;

revoke all on function public.claim_social_media_orphans(integer) from public;
revoke execute on function public.claim_social_media_orphans(integer) from public, anon, authenticated;
grant execute on function public.claim_social_media_orphans(integer) to service_role;

create or replace function public.resolve_social_post_media(
  p_post uuid,
  p_position integer
)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select m.storage_path
    from public.social_post_media m
    join public.social_posts sp on sp.id = m.post_id and sp.status = 'published'
    join public.providers p on p.id = sp.provider_id and p.is_published
    join public.social_media_objects o on o.storage_path = m.storage_path
      and o.bucket_id = 'service-images'
      and o.post_id = sp.id
      and o.state = 'attached'
   where m.post_id = p_post
     and m.position = p_position
     and m.storage_path like 'providers/' || sp.provider_id || '/posts/' || sp.id || '/%'
$$;

revoke all on function public.resolve_social_post_media(uuid, integer) from public;
revoke execute on function public.resolve_social_post_media(uuid, integer) from public, anon, authenticated;
grant execute on function public.resolve_social_post_media(uuid, integer) to service_role;
