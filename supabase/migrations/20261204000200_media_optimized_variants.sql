-- #84: variantes otimizadas de mídia.
-- Cada upload do pipeline único gera, além do objeto original, uma variante
-- otimizada (redimensionada, recomprimida) no caminho
-- `providers/{provider}/{avatar|cover|services/{service}}/optimized/{uuid}.{ext}`.
-- As referências no banco continuam apontando para o caminho canônico do
-- original; a variante é derivada deterministicamente dele.
--
-- Esta migration amplia a gramática de caminhos para aceitar o segmento
-- opcional `optimized/`: as constraints de formato e as políticas de Storage
-- (mesmos nomes, mesma lógica de ownership via providers.owner_id =
-- auth.uid()) são derrubadas e recriadas com a gramática estendida. A leitura
-- pública (service_images_public_read) não muda. Serviços/avatares/capas com
-- caminhos na gramática anterior continuam válidos (o segmento é opcional).

-- Constraints de formato de caminho.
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

-- Políticas de Storage: gramática estendida (segmento `optimized` opcional).
-- `coalesce(foldername[n], '') in ('', 'optimized')` aceita tanto o objeto
-- original quanto a variante derivada; a checagem de ownership é a mesma.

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
