-- Capa (banner) do prestador: reutiliza o bucket service-images e o validador
-- único de imagem (inspectServiceImage). Writes são scoped a providers.owner_id;
-- leitura pública é intencional (capa aparece em páginas públicas de booking).
-- Seguir o mesmo padrão documentado em docs/SEGURANCA-ISOLAMENTO.md §4.2.
alter table public.providers
  add column cover_path text;

alter table public.providers
  add constraint providers_cover_path_format
  check (
    cover_path is null
    or cover_path ~* (
      '^providers/' || id::text ||
      '/cover/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    )
  );

create policy "provider_covers_owner_insert"
  on storage.objects for insert to authenticated
  with check (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'cover'
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  );

create policy "provider_covers_owner_update"
  on storage.objects for update to authenticated
  using (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'cover'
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
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  );

create policy "provider_covers_owner_delete"
  on storage.objects for delete to authenticated
  using (
    storage.objects.bucket_id = 'service-images'
    and (storage.foldername(storage.objects.name))[1] = 'providers'
    and (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(storage.objects.name))[3] = 'cover'
    and storage.filename(storage.objects.name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists (
      select 1
      from public.providers p
      where p.id::text = (storage.foldername(storage.objects.name))[2]
        and p.owner_id = (select auth.uid())
    )
  );
