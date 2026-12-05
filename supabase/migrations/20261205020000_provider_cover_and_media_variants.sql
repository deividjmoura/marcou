-- =============================================================================
-- Migration: 20261205020000_provider_cover_and_media_variants.sql
-- Escopo: Capa do negócio (`providers.cover_path`), imagem obrigatória para
-- novos serviços (`services.requires_image`) e gramática estendida de variantes
-- otimizadas (`optimized/`) nas constraints e políticas do bucket `service-images`.
-- Consolida as PRs #199 (Frente A de #84 / #52) de forma forward-only.
-- =============================================================================

-- 1. Colunas aditivas (idempotente / compatível com dados legados)
alter table public.providers
  add column if not exists cover_path text;

alter table public.services
  add column if not exists requires_image boolean not null default false;

comment on column public.services.requires_image is
  'true para serviços criados após a imagem obrigatória (#52/#84); false para serviços legados, que mantêm compatibilidade com placeholder.';

-- 2. Constraints de formato de caminho aceitando o segmento opcional `optimized/`
alter table public.services drop constraint if exists services_image_path_format;
alter table public.services
  add constraint services_image_path_format
  check (
    image_path is null
    or image_path ~* (
      '^providers/' || provider_id::text ||
      '/services/[0-9a-f-]{36}(/optimized)?/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    )
  );

alter table public.providers drop constraint if exists providers_avatar_path_format;
alter table public.providers
  add constraint providers_avatar_path_format
  check (
    avatar_path is null
    or avatar_path ~* (
      '^providers/' || id::text ||
      '/avatar(/optimized)?/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    )
  );

alter table public.providers drop constraint if exists providers_cover_path_format;
alter table public.providers
  add constraint providers_cover_path_format
  check (
    cover_path is null
    or cover_path ~* (
      '^providers/' || id::text ||
      '/cover(/optimized)?/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    )
  );

-- 3. Políticas de Storage (`service-images`) com segmento `optimized/` opcional
--    e checagem de ownership via `providers.owner_id = auth.uid()`.
drop policy if exists "service_images_owner_insert" on storage.objects;
create policy "service_images_owner_insert"
  on storage.objects for insert to authenticated
  with check (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'services'
    and (storage.foldername(storage.objects.name))[4] ~* '^[0-9a-f-]{36}$'
    and coalesce((storage.foldername(storage.objects.name))[5], '') in ('', 'optimized')
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      join public.services s on s.provider_id = p.id
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and s.id::text = (storage.foldername(storage.objects.name))[4]
        and p.owner_id = (select auth.uid())
    )
  );

drop policy if exists "service_images_owner_update" on storage.objects;
create policy "service_images_owner_update"
  on storage.objects for update to authenticated
  using (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'services'
    and (storage.foldername(storage.objects.name))[4] ~* '^[0-9a-f-]{36}$'
    and coalesce((storage.foldername(storage.objects.name))[5], '') in ('', 'optimized')
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      join public.services s on s.provider_id = p.id
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and s.id::text = (storage.foldername(storage.objects.name))[4]
        and p.owner_id = (select auth.uid())
    )
  )
  with check (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'services'
    and (storage.foldername(storage.objects.name))[4] ~* '^[0-9a-f-]{36}$'
    and coalesce((storage.foldername(storage.objects.name))[5], '') in ('', 'optimized')
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      join public.services s on s.provider_id = p.id
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and s.id::text = (storage.foldername(storage.objects.name))[4]
        and p.owner_id = (select auth.uid())
    )
  );

drop policy if exists "service_images_owner_delete" on storage.objects;
create policy "service_images_owner_delete"
  on storage.objects for delete to authenticated
  using (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'services'
    and (storage.foldername(storage.objects.name))[4] ~* '^[0-9a-f-]{36}$'
    and coalesce((storage.foldername(storage.objects.name))[5], '') in ('', 'optimized')
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      join public.services s on s.provider_id = p.id
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and s.id::text = (storage.foldername(storage.objects.name))[4]
        and p.owner_id = (select auth.uid())
    )
  );

drop policy if exists "provider_avatars_owner_insert" on storage.objects;
create policy "provider_avatars_owner_insert"
  on storage.objects for insert to authenticated
  with check (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'avatar'
    and coalesce((storage.foldername(storage.objects.name))[4], '') in ('', 'optimized')
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  );

drop policy if exists "provider_avatars_owner_update" on storage.objects;
create policy "provider_avatars_owner_update"
  on storage.objects for update to authenticated
  using (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'avatar'
    and coalesce((storage.foldername(storage.objects.name))[4], '') in ('', 'optimized')
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  )
  with check (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'avatar'
    and coalesce((storage.foldername(storage.objects.name))[4], '') in ('', 'optimized')
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  );

drop policy if exists "provider_avatars_owner_delete" on storage.objects;
create policy "provider_avatars_owner_delete"
  on storage.objects for delete to authenticated
  using (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'avatar'
    and coalesce((storage.foldername(storage.objects.name))[4], '') in ('', 'optimized')
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  );

drop policy if exists "provider_covers_owner_insert" on storage.objects;
create policy "provider_covers_owner_insert"
  on storage.objects for insert to authenticated
  with check (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'cover'
    and coalesce((storage.foldername(storage.objects.name))[4], '') in ('', 'optimized')
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  );

drop policy if exists "provider_covers_owner_update" on storage.objects;
create policy "provider_covers_owner_update"
  on storage.objects for update to authenticated
  using (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'cover'
    and coalesce((storage.foldername(storage.objects.name))[4], '') in ('', 'optimized')
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  )
  with check (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'cover'
    and coalesce((storage.foldername(storage.objects.name))[4], '') in ('', 'optimized')
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  );

drop policy if exists "provider_covers_owner_delete" on storage.objects;
create policy "provider_covers_owner_delete"
  on storage.objects for delete to authenticated
  using (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'cover'
    and coalesce((storage.foldername(storage.objects.name))[4], '') in ('', 'optimized')
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  );
