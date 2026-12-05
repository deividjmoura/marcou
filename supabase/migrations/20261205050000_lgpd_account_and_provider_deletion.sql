-- =============================================================================
-- Migration 20261205050000: Encerramento de conta e de estabelecimento (LGPD)
-- =============================================================================
-- Achado ALTO-03: permite ao titular encerrar o próprio estabelecimento
-- (`providers`) ou a própria conta (`auth.users`) de forma transacional,
-- auditável e em conformidade com a LGPD (Art. 16 e Art. 18, VI), sem perder o
-- histórico contábil/operacional da contraparte e sem deixar mídias órfãs no
-- Storage.
--
-- Invariantes:
-- 1. Reservas futuras ativas (`pending_payment`, `pending_review`, `confirmed`
--    com `ends_at > now()`) são canceladas transacionalmente com evento de
--    auditoria em `booking_events` (disparando notificações e sincronização de
--    agenda da contraparte).
-- 2. Reservas históricas não são apagadas quando apenas uma das partes encerra
--    a conta ou o negócio: `customer_id`, `provider_id` e `service_id` passam a
--    aceitar `NULL` com `ON DELETE SET NULL`, `provider_name_snapshot` preserva
--    o nome do estabelecimento para o cliente, e os dados pessoais do titular
--    excluído (`customer_name`, `customer_phone`) são anonimizados nas reservas
--    em que ele era o cliente.
-- 3. Quando `provider_id` e `customer_id` de uma reserva se tornam ambos `NULL`
--    (nenhum participante restante), a reserva residual é removida.
-- 4. Todas as mídias do estabelecimento (`service-images` e `social-media`) são
--    coletadas antes da remoção para deleção física no Storage pelo servidor,
--    além de gravar tombstones `pending_delete` em `social_media_objects` para
--    reconciliação em caso de falha transitória de rede.
-- 5. As RPCs `prepare_provider_closure(uuid)` e `prepare_account_deletion(uuid)`
--    são `SECURITY DEFINER` com `search_path = pg_catalog, public` e executáveis
--    exclusivamente por `service_role`.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Evolução aditiva de FKs e snapshots para suportar anonimização / SET NULL
-- ---------------------------------------------------------------------------
alter table public.bookings
  add column if not exists provider_name_snapshot text;

update public.bookings b
   set provider_name_snapshot = p.display_name
  from public.providers p
 where p.id = b.provider_id
   and b.provider_name_snapshot is null;

alter table public.bookings
  drop constraint if exists bookings_service_belongs_to_provider;

alter table public.bookings
  drop constraint if exists bookings_provider_id_fkey,
  drop constraint if exists bookings_customer_id_fkey;

alter table public.bookings
  alter column provider_id drop not null,
  alter column customer_id drop not null,
  alter column service_id drop not null;

alter table public.bookings
  add constraint bookings_provider_id_fkey
    foreign key (provider_id) references public.providers (id) on delete set null,
  add constraint bookings_customer_id_fkey
    foreign key (customer_id) references auth.users (id) on delete set null,
  add constraint bookings_service_id_fkey
    foreign key (service_id) references public.services (id) on delete set null;

-- Integridade composta quando ambos `provider_id` e `service_id` estão presentes:
-- em PostgreSQL `MATCH SIMPLE` permite que qualquer um dos dois fique NULL após
-- exclusão de serviço/estabelecimento, mas continua exigindo par válido na criação.
alter table public.bookings
  add constraint bookings_service_belongs_to_provider
    foreign key (provider_id, service_id)
    references public.services (provider_id, id)
    match simple
    on delete set null;

-- `booking_services`: preserva os snapshots dos itens mesmo após remoção de
-- `services` ou `providers`.
alter table public.booking_services
  drop constraint if exists booking_services_provider_service_fk,
  drop constraint if exists booking_services_unique_service;

alter table public.booking_services
  alter column provider_id drop not null,
  alter column service_id drop not null;

create unique index if not exists booking_services_unique_service_idx
  on public.booking_services (booking_id, service_id)
  where service_id is not null;

alter table public.booking_services
  add constraint booking_services_provider_service_fk
    foreign key (provider_id, service_id)
    references public.services (provider_id, id)
    match simple
    on delete set null;

-- `service_category_suggestions`: não bloquear deleção de `auth.users` quando
-- um prestador submeteu sugestão no passado.
alter table public.service_category_suggestions
  drop constraint if exists service_category_suggestions_submitted_by_fkey;

alter table public.service_category_suggestions
  alter column submitted_by drop not null;

alter table public.service_category_suggestions
  add constraint service_category_suggestions_submitted_by_fkey
    foreign key (submitted_by) references auth.users (id) on delete set null;

-- ---------------------------------------------------------------------------
-- 2. Trigger de preenchimento automático de `provider_name_snapshot` em novas
--    reservas (mantém `create_booking` intacta e garante snapshot sempre preenchido)
-- ---------------------------------------------------------------------------
create or replace function public.fill_booking_provider_snapshot()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.provider_name_snapshot is null and new.provider_id is not null then
    select p.display_name
      into new.provider_name_snapshot
      from public.providers p
     where p.id = new.provider_id;
  end if;
  return new;
end;
$$;

revoke all on function public.fill_booking_provider_snapshot()
  from public, anon, authenticated, service_role;

drop trigger if exists bookings_fill_provider_snapshot on public.bookings;
create trigger bookings_fill_provider_snapshot
  before insert on public.bookings
  for each row execute function public.fill_booking_provider_snapshot();

-- ---------------------------------------------------------------------------
-- 3. Endurecimento de `notify_on_booking_event` e `booking_counterparty_phone`
--    quando uma contraparte já encerrou a conta ou o estabelecimento (`NULL`)
-- ---------------------------------------------------------------------------
create or replace function public.notify_on_booking_event()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_booking public.bookings;
  v_provider public.providers;
  v_when text;
begin
  select * into v_booking from public.bookings where id = new.booking_id;
  if not found then
    return null;
  end if;

  if v_booking.provider_id is not null then
    select * into v_provider from public.providers where id = v_booking.provider_id;
  end if;

  v_when := to_char(
    v_booking.starts_at at time zone v_booking.timezone,
    'DD/MM/YYYY HH24:MI'
  );

  insert into public.notifications
    (recipient_id, kind, title, body, booking_id, event_key)
  select
    payload.recipient_id,
    payload.kind,
    payload.title,
    payload.body,
    v_booking.id,
    new.id::text
  from public.notification_payloads(
    new.event_type, v_booking, v_provider, v_when
  ) as payload
  where payload.recipient_id is not null
  on conflict (recipient_id, event_key) do nothing;

  return null;
end;
$$;

revoke all on function public.notify_on_booking_event()
  from public, anon, authenticated, service_role;

create or replace function public.booking_counterparty_phone(p_booking_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_booking public.bookings%rowtype;
  v_owner_id uuid;
  v_phone text;
begin
  if v_uid is null then
    return null;
  end if;

  select * into v_booking
  from public.bookings
  where id = p_booking_id;

  if not found or v_booking.provider_id is null then
    return null;
  end if;

  select p.owner_id into v_owner_id
  from public.providers p
  where p.id = v_booking.provider_id;

  if v_owner_id is null then
    return null;
  end if;

  -- Prestador (dono): telefone do cliente gravado na reserva (vazio se cliente excluiu conta)
  if v_owner_id = v_uid then
    return nullif(btrim(v_booking.customer_phone), '');
  end if;

  -- Cliente da reserva: telefone do perfil do dono do negócio
  if v_booking.customer_id is not null and v_booking.customer_id = v_uid then
    select nullif(btrim(pr.phone), '') into v_phone
    from public.profiles pr
    where pr.id = v_owner_id;
    return v_phone;
  end if;

  return null;
end;
$$;

revoke all on function public.booking_counterparty_phone(uuid) from public, anon, authenticated;
grant execute on function public.booking_counterparty_phone(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. RPC server-only: encerrar apenas o estabelecimento (`providers`) mantendo
--    a conta pessoal do titular ativa.
-- ---------------------------------------------------------------------------
create or replace function public.prepare_provider_closure(p_owner_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_provider public.providers%rowtype;
  v_service_images text[] := '{}'::text[];
  v_social_media text[] := '{}'::text[];
  v_cancelled_count integer := 0;
begin
  if p_owner_id is null then
    raise exception 'owner_required' using errcode = 'P0001';
  end if;

  select * into v_provider
    from public.providers
   where owner_id = p_owner_id
   for update;

  if not found then
    raise exception 'provider_not_found' using errcode = 'P0001';
  end if;

  -- Coleta caminhos em `service-images` (avatar, capa, imagens de serviços e mídias de posts).
  select coalesce(array_agg(distinct path_item) filter (where path_item is not null), '{}'::text[])
    into v_service_images
    from (
      select nullif(btrim(v_provider.avatar_path), '') as path_item
      union all
      select case
               when nullif(btrim(v_provider.avatar_path), '') is not null
               then regexp_replace(btrim(v_provider.avatar_path), '/([^/]+)$', '/optimized/\1')
             end
      union all
      select nullif(btrim(v_provider.cover_path), '')
      union all
      select case
               when nullif(btrim(v_provider.cover_path), '') is not null
               then regexp_replace(btrim(v_provider.cover_path), '/([^/]+)$', '/optimized/\1')
             end
      union all
      select nullif(btrim(s.image_path), '')
        from public.services s
       where s.provider_id = v_provider.id
      union all
      select case
               when nullif(btrim(s.image_path), '') is not null
               then regexp_replace(btrim(s.image_path), '/([^/]+)$', '/optimized/\1')
             end
        from public.services s
       where s.provider_id = v_provider.id
      union all
      select m.storage_path
        from public.social_post_media m
        join public.social_posts sp on sp.id = m.post_id
       where sp.provider_id = v_provider.id
         and m.storage_path like ('providers/' || v_provider.id::text || '/%')
      union all
      select o.storage_path
        from public.social_media_objects o
       where o.bucket_id = 'service-images'
         and o.storage_path like ('providers/' || v_provider.id::text || '/%')
    ) collected;

  -- Coleta eventuais caminhos legados em `social-media` (`social/<provider_id>/...`).
  select coalesce(array_agg(distinct path_item) filter (where path_item is not null), '{}'::text[])
    into v_social_media
    from (
      select m.storage_path as path_item
        from public.social_post_media m
        join public.social_posts sp on sp.id = m.post_id
       where sp.provider_id = v_provider.id
         and m.storage_path like 'social/%'
      union all
      select o.storage_path
        from public.social_media_objects o
       where o.bucket_id = 'social-media'
         and o.storage_path like ('social/' || v_provider.id::text || '/%')
    ) social_paths;

  -- Marca tombstones `deleting` no ledger de mídia social para barrar reuso e habilitar GC.
  update public.social_media_objects o
     set state = 'deleting',
         post_id = null
   where o.storage_path like ('providers/' || v_provider.id::text || '/%')
      or o.storage_path like ('social/' || v_provider.id::text || '/%')
      or exists (
        select 1
          from public.social_posts sp
         where sp.id = o.post_id
           and sp.provider_id = v_provider.id
      );

  -- Garante que todas as reservas do prestador tenham `provider_name_snapshot`.
  update public.bookings
     set provider_name_snapshot = coalesce(provider_name_snapshot, v_provider.display_name)
   where provider_id = v_provider.id;

  -- Cancela reservas ativas futuras com trilha de auditoria (dispara notificação ao cliente).
  with cancelled as (
    update public.bookings b
       set status = 'cancelled',
           updated_at = now()
     where b.provider_id = v_provider.id
       and b.status in ('pending_payment', 'pending_review', 'confirmed')
       and b.ends_at > now()
    returning b.id
  ),
  logged as (
    insert into public.booking_events
      (booking_id, event_type, actor_id, source, reason, external_event_id)
    select
      c.id,
      'booking.cancelled',
      p_owner_id,
      'system',
      'Estabelecimento encerrado pelo titular',
      'provider-closure-cancel-' || c.id::text
    from cancelled c
    on conflict (source, external_event_id) do nothing
    returning booking_id
  )
  select count(*)::integer into v_cancelled_count from cancelled;

  -- Remove o estabelecimento (CASCADE em services, rules, exceptions, areas,
  -- calendar_connections, social_posts/post_media/follows; SET NULL em bookings).
  delete from public.providers where id = v_provider.id;

  -- Limpa reservas residuais sem nenhum participante restante.
  delete from public.bookings
   where provider_id is null
     and customer_id is null;

  -- Volta preferência de modo da conta para cliente.
  update public.account_preferences
     set preferred_mode = 'customer',
         updated_at = now()
   where user_id = p_owner_id;

  return jsonb_build_object(
    'providerId', v_provider.id,
    'providerSlug', v_provider.slug,
    'cancelledBookings', v_cancelled_count,
    'serviceImagePaths', to_jsonb(v_service_images),
    'socialMediaPaths', to_jsonb(v_social_media)
  );
end;
$$;

revoke all on function public.prepare_provider_closure(uuid)
  from public, anon, authenticated;
grant execute on function public.prepare_provider_closure(uuid)
  to service_role;

-- ---------------------------------------------------------------------------
-- 5. RPC server-only: preparar exclusão completa da conta (`auth.users`) sob LGPD
-- ---------------------------------------------------------------------------
create or replace function public.prepare_account_deletion(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_provider_result jsonb := null;
  v_service_images text[] := '{}'::text[];
  v_social_media text[] := '{}'::text[];
  v_cancelled_as_provider integer := 0;
  v_cancelled_as_customer integer := 0;
  v_anonymized_bookings integer := 0;
begin
  if p_user_id is null then
    raise exception 'user_required' using errcode = 'P0001';
  end if;

  if not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'account_not_found' using errcode = 'P0001';
  end if;

  -- 1) Se o titular também possui estabelecimento, encerra-o primeiro na mesma transação.
  if exists (select 1 from public.providers where owner_id = p_user_id) then
    v_provider_result := public.prepare_provider_closure(p_user_id);
    v_cancelled_as_provider := coalesce((v_provider_result ->> 'cancelledBookings')::integer, 0);
    select coalesce(array_agg(value), '{}'::text[])
      into v_service_images
      from jsonb_array_elements_text(coalesce(v_provider_result -> 'serviceImagePaths', '[]'::jsonb)) as t(value);
    select coalesce(array_agg(value), '{}'::text[])
      into v_social_media
      from jsonb_array_elements_text(coalesce(v_provider_result -> 'socialMediaPaths', '[]'::jsonb)) as t(value);
  end if;

  -- 2) Cancela reservas futuras ativas em que o titular é cliente (notifica o prestador).
  with cancelled as (
    update public.bookings b
       set status = 'cancelled',
           updated_at = now()
     where b.customer_id = p_user_id
       and b.status in ('pending_payment', 'pending_review', 'confirmed')
       and b.ends_at > now()
    returning b.id
  ),
  logged as (
    insert into public.booking_events
      (booking_id, event_type, actor_id, source, reason, external_event_id)
    select
      c.id,
      'booking.cancelled',
      p_user_id,
      'system',
      'Conta encerrada pelo cliente',
      'account-deletion-cancel-' || c.id::text
    from cancelled c
    on conflict (source, external_event_id) do nothing
    returning booking_id
  )
  select count(*)::integer into v_cancelled_as_customer from cancelled;

  -- 3) Anonimiza PII do cliente nas reservas remanescentes do prestador e desvincula `customer_id`.
  with anonymized as (
    update public.bookings
       set customer_id = null,
           customer_name = 'Conta encerrada',
           customer_phone = '',
           updated_at = now()
     where customer_id = p_user_id
    returning id
  )
  select count(*)::integer into v_anonymized_bookings from anonymized;

  -- 4) Remove reservas residuais em que ambos os lados já não existem.
  delete from public.bookings
   where provider_id is null
     and customer_id is null;

  -- 5) Remove comentários sociais de autoria do titular (ou marca removidos e apaga via CASCADE no auth.users).
  -- Nota: o DELETE final em `auth.users` executa ON DELETE CASCADE em profiles,
  -- notifications, notification_preferences, legal_acceptances, account_preferences,
  -- feature_flag_overrides, email_delivery_queue, social_follows, social_reactions,
  -- social_saves, social_comments, social_blocks, social_mutes e social_reports,
  -- e ON DELETE SET NULL em booking_events.actor_id e sugestões/categorias.

  return jsonb_build_object(
    'userId', p_user_id,
    'hadProvider', v_provider_result is not null,
    'cancelledProviderBookings', v_cancelled_as_provider,
    'cancelledCustomerBookings', v_cancelled_as_customer,
    'anonymizedCustomerBookings', v_anonymized_bookings,
    'serviceImagePaths', to_jsonb(v_service_images),
    'socialMediaPaths', to_jsonb(v_social_media)
  );
end;
$$;

revoke all on function public.prepare_account_deletion(uuid)
  from public, anon, authenticated;
grant execute on function public.prepare_account_deletion(uuid)
  to service_role;
