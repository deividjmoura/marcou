-- Marcou — pré-verificação READ-ONLY de produção (migrations 01–25)
-- Projeto esperado: peornypgltuueubmsucm
-- Executar no SQL Editor do projeto oficial. Este arquivo contém somente SELECT.
-- Não cria tabelas temporárias, não chama RPCs e não altera schema/dados/histórico.
-- Salve/exporte todos os resultados para revisão antes de qualquer ação remota.

-- 0. Identidade e contexto da conexão (confirme que é o projeto correto no Dashboard).
select
  current_database() as database_name,
  current_user as connected_role,
  current_setting('server_version') as postgres_version,
  current_setting('search_path') as search_path,
  now() as checked_at,
  'peornypgltuueubmsucm' as expected_project_ref;

-- 1. Estrutura real da tabela de histórico e registros completos.
-- to_jsonb(row) evita presumir que a tabela tenha coluna "name" (versões do CLI variam).
select
  c.ordinal_position,
  c.column_name,
  c.data_type,
  c.is_nullable
from information_schema.columns c
where c.table_schema = 'supabase_migrations'
  and c.table_name = 'schema_migrations'
order by c.ordinal_position;

select
  to_jsonb(sm) ->> 'version' as version,
  jsonb_typeof(to_jsonb(sm) -> 'statements') as statements_type,
  case
    when jsonb_typeof(to_jsonb(sm) -> 'statements') = 'array'
    then jsonb_array_length(to_jsonb(sm) -> 'statements')
  end as statement_count,
  case
    when to_jsonb(sm) ? 'statements'
    then octet_length((to_jsonb(sm) -> 'statements')::text)
  end as statements_json_bytes,
  case
    when to_jsonb(sm) ? 'statements'
    then md5((to_jsonb(sm) -> 'statements')::text)
  end as statements_json_md5,
  to_jsonb(sm) as complete_record
from supabase_migrations.schema_migrations sm
order by to_jsonb(sm) ->> 'version';

-- 2. Compare as 25 versões locais esperadas com o histórico remoto.
-- "remote_present=false" significa apenas que a versão local exata não está registrada;
-- NÃO significa que os objetos da migration estejam ausentes.
with expected(position, version, file_name) as (
  values
    (1,  '202611150001',   '202611150001_initial_schema.sql'),
    (2,  '202611150002',   '202611150002_booking_operations.sql'),
    (3,  '202611150003',   '202611150003_notifications.sql'),
    (4,  '202611160001',   '202611160001_provider_description.sql'),
    (5,  '20261116035000', '20261116035000_fix_booking_idempotency_authorization.sql'),
    (6,  '202611230001',   '202611230001_legal_documents_and_acceptances.sql'),
    (7,  '20261123130000', '20261123130000_social_rollout_foundation.sql'),
    (8,  '20261123133000', '20261123133000_harden_security_definer_grants.sql'),
    (9,  '20261123140000', '20261123140000_account_modes.sql'),
    (10, '20261123143000', '20261123143000_discovery_taxonomy_service_areas.sql'),
    (11, '20261125120000', '20261125120000_booking_multiple_services.sql'),
    (12, '20261125130000', '20261125130000_table_privileges_matrix.sql'),
    (13, '20261125140000', '20261125140000_harden_public_table_privileges.sql'),
    (14, '20261125153000', '20261125153000_google_calendar_sync.sql'),
    (15, '20261127000000', '20261127000000_booking_transition_concurrency_lock.sql'),
    (16, '20261127000100', '20261127000100_reminder_concurrency_lock.sql'),
    (17, '20261128000000', '20261128000000_calendar_worker_fencing.sql'),
    (18, '20261128000100', '20261128000100_calendar_disconnect_revocation_retry.sql'),
    (19, '20261128000200', '20261128000200_booking_definer_search_path.sql'),
    (20, '20261128000300', '20261128000300_booking_counterparty_phone.sql'),
    (21, '20261128000400', '20261128000400_service_images_storage.sql'),
    (22, '20261128000500', '20261128000500_notification_preferences.sql'),
    (23, '20261128000600', '20261128000600_provider_avatar_storage.sql'),
    (24, '20261128000700', '20261128000700_email_delivery_queue.sql'),
    (25, '20261128000800', '20261128000800_email_queue_recipient_binding.sql')
)
select
  e.position,
  e.version as local_version,
  e.file_name,
  (sm.version is not null) as remote_present,
  sm.version as matching_remote_version
from expected e
left join supabase_migrations.schema_migrations sm
  on sm.version = e.version
order by e.position;

-- 3. Tabelas centrais esperadas nas migrations 01–25.
with expected(table_name) as (
  values
    ('profiles'), ('providers'), ('services'), ('availability_rules'),
    ('availability_exceptions'), ('bookings'), ('booking_events'),
    ('notifications'), ('legal_documents'), ('legal_acceptances'),
    ('app_runtime_config'), ('feature_flags'), ('feature_flag_overrides'),
    ('account_preferences'), ('service_categories'), ('service_category_versions'),
    ('service_category_aliases'), ('service_category_suggestions'),
    ('provider_service_areas'), ('booking_services'), ('calendar_connections'),
    ('calendar_sync_outbox'), ('booking_calendar_events'),
    ('notification_preferences'), ('email_delivery_queue')
)
select
  e.table_name,
  to_regclass('public.' || e.table_name) as resolved_relation,
  coalesce(c.relkind = 'r', false) as is_table,
  coalesce(c.relrowsecurity, false) as rls_enabled,
  coalesce(c.relforcerowsecurity, false) as rls_forced
from expected e
left join pg_class c on c.oid = to_regclass('public.' || e.table_name)
order by e.table_name;

-- 4. Todas as colunas efetivamente presentes nas tabelas esperadas.
select table_name, ordinal_position, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in (
    'profiles','providers','services','availability_rules','availability_exceptions',
    'bookings','booking_events','notifications','legal_documents','legal_acceptances',
    'app_runtime_config','feature_flags','feature_flag_overrides','account_preferences',
    'service_categories','service_category_versions','service_category_aliases',
    'service_category_suggestions','provider_service_areas','booking_services',
    'calendar_connections','calendar_sync_outbox','booking_calendar_events',
    'notification_preferences','email_delivery_queue'
  )
order by table_name, ordinal_position;

-- 5. Constraints (PK, FK, UNIQUE, CHECK) nas tabelas esperadas.
select
  t.relname as table_name,
  con.conname as constraint_name,
  con.contype as constraint_type,
  pg_get_constraintdef(con.oid, true) as definition,
  con.convalidated as validated
from pg_constraint con
join pg_class t on t.oid = con.conrelid
join pg_namespace n on n.oid = t.relnamespace
where n.nspname = 'public'
  and t.relname in (
    'profiles','providers','services','availability_rules','availability_exceptions',
    'bookings','booking_events','notifications','legal_documents','legal_acceptances',
    'app_runtime_config','feature_flags','feature_flag_overrides','account_preferences',
    'service_categories','service_category_versions','service_category_aliases',
    'service_category_suggestions','provider_service_areas','booking_services',
    'calendar_connections','calendar_sync_outbox','booking_calendar_events',
    'notification_preferences','email_delivery_queue'
  )
order by t.relname, con.conname;

-- 6. Índices presentes nas tabelas esperadas (inclui nomes, colunas e predicados).
select
  tab.relname as table_name,
  idx.relname as index_name,
  i.indisprimary as is_primary,
  i.indisunique as is_unique,
  i.indisvalid as is_valid,
  pg_get_indexdef(i.indexrelid) as definition
from pg_index i
join pg_class tab on tab.oid = i.indrelid
join pg_class idx on idx.oid = i.indexrelid
join pg_namespace n on n.oid = tab.relnamespace
where n.nspname = 'public'
  and tab.relname in (
    'profiles','providers','services','availability_rules','availability_exceptions',
    'bookings','booking_events','notifications','legal_documents','legal_acceptances',
    'app_runtime_config','feature_flags','feature_flag_overrides','account_preferences',
    'service_categories','service_category_versions','service_category_aliases',
    'service_category_suggestions','provider_service_areas','booking_services',
    'calendar_connections','calendar_sync_outbox','booking_calendar_events',
    'notification_preferences','email_delivery_queue'
  )
order by tab.relname, idx.relname;

-- 7. Funções/RPCs introduzidas ou alteradas nas migrations 02–25.
with expected(function_name) as (
  values
    ('is_interval_available'), ('expire_stale_bookings'), ('get_provider_schedule'),
    ('create_booking'), ('transition_booking'), ('notification_payloads'),
    ('notify_on_booking_event'), ('create_booking_reminders'),
    ('mark_notification_read'), ('mark_all_notifications_read'),
    ('has_current_legal_acceptances'), ('get_pending_legal_documents'),
    ('record_legal_acceptances'), ('is_feature_enabled'),
    ('is_public_feature_enabled'), ('get_preferred_mode'), ('set_preferred_mode'),
    ('normalize_discovery_key'), ('validate_service_discovery_configuration'),
    ('protect_last_customer_service_area'), ('get_public_provider_discovery'),
    ('booking_service_totals'), ('enqueue_calendar_sync_from_booking_event'),
    ('enqueue_calendar_backfill_on_connect'), ('claim_calendar_sync_jobs'),
    ('consume_calendar_oauth_state'), ('finalize_calendar_disconnect'),
    ('complete_calendar_disconnect'), ('booking_counterparty_phone'),
    ('is_notification_enabled'), ('enqueue_email_delivery'),
    ('reprocess_dead_email_delivery')
)
select
  e.function_name,
  p.oid::regprocedure as exact_signature,
  p.prosecdef as security_definer,
  p.proconfig as function_settings,
  pg_get_function_identity_arguments(p.oid) as identity_arguments,
  pg_get_function_result(p.oid) as result_type
from expected e
left join pg_proc p
  on p.proname = e.function_name
 and p.pronamespace = 'public'::regnamespace
order by e.function_name, p.oid::regprocedure::text;

-- 8. Todas as funções SECURITY DEFINER em public: conferir search_path e EXECUTE.
select
  p.oid::regprocedure as function_signature,
  p.proconfig as function_settings,
  p.proacl as raw_acl,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
  has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_can_execute
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and p.prosecdef
order by p.oid::regprocedure::text;

-- 9. Triggers de aplicação (inclui triggers de reservas, notificações, descoberta e agenda).
select
  c.relname as table_name,
  t.tgname as trigger_name,
  pg_get_triggerdef(t.oid, true) as definition,
  t.tgenabled as enabled_state
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and not t.tgisinternal
order by c.relname, t.tgname;

-- 10. Policies de RLS das tabelas esperadas + policies do Storage.
select
  schemaname, tablename, policyname, permissive, roles,
  cmd, qual, with_check
from pg_policies
where (schemaname = 'public' and tablename in (
    'profiles','providers','services','availability_rules','availability_exceptions',
    'bookings','booking_events','notifications','legal_documents','legal_acceptances',
    'app_runtime_config','feature_flags','feature_flag_overrides','account_preferences',
    'service_categories','service_category_versions','service_category_aliases',
    'service_category_suggestions','provider_service_areas','booking_services',
    'calendar_connections','calendar_sync_outbox','booking_calendar_events',
    'notification_preferences','email_delivery_queue'
  ))
   or (schemaname = 'storage' and tablename = 'objects')
order by schemaname, tablename, policyname;

-- 11. Buckets e metadados (migrations 21 e 23 reutilizam service-images).
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
order by id;

-- 12. Grants efetivos nas tabelas de aplicação (matriz das migrations 12 e 13).
select
  table_name, grantee, privilege_type, is_grantable
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in (
    'profiles','providers','services','availability_rules','availability_exceptions',
    'bookings','booking_events','notifications','legal_documents','legal_acceptances',
    'app_runtime_config','feature_flags','feature_flag_overrides','account_preferences',
    'service_categories','service_category_versions','service_category_aliases',
    'service_category_suggestions','provider_service_areas','booking_services',
    'calendar_connections','calendar_sync_outbox','booking_calendar_events',
    'notification_preferences','email_delivery_queue'
  )
order by table_name, grantee, privilege_type;

-- 13. Verificações pontuais de objetos críticos das migrations 04, 05, 19, 20, 21, 22–25.
select
  'providers.description' as object_name,
  exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='providers' and column_name='description'
  ) as exists;
select
  'services.image_path' as object_name,
  exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='services' and column_name='image_path'
  ) as exists;
select
  'providers.avatar_path' as object_name,
  exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='providers' and column_name='avatar_path'
  ) as exists;
select
  'booking_counterparty_phone(uuid)' as object_name,
  to_regprocedure('public.booking_counterparty_phone(uuid)') is not null as exists;
select
  'booking_events_notify' as object_name,
  exists (
    select 1 from pg_trigger
    where tgname='booking_events_notify' and not tgisinternal
  ) as exists;

-- 14. Resumo objetivo do que falta entre os principais blocos (não substitui leitura das definições).
select
  to_regclass('public.booking_services') is not null as multiple_services_table,
  to_regclass('public.legal_documents') is not null as legal_documents_table,
  to_regclass('public.calendar_connections') is not null as calendar_connections_table,
  to_regclass('public.notification_preferences') is not null as notification_preferences_table,
  to_regclass('public.email_delivery_queue') is not null as email_delivery_queue_table,
  to_regclass('public.rate_limit_buckets') is not null as rate_limit_buckets_table,
  to_regclass('public.social_posts') is not null as social_posts_table,
  to_regclass('public.social_media_objects') is not null as social_media_objects_table;

-- 15. Definições completas das RPCs de reserva mais sensíveis.
-- Revisar especialmente a autorização do replay por external_event_id em create_booking.
select
  p.oid::regprocedure as function_signature,
  p.prosecdef as security_definer,
  p.proconfig as function_settings,
  p.proacl as raw_acl,
  pg_get_functiondef(p.oid) as full_definition
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and p.proname in ('create_booking', 'transition_booking')
order by p.oid::regprocedure::text;

-- 16. Definição da constraint da descrição do prestador (migration 04).
select
  con.conname,
  pg_get_constraintdef(con.oid, true) as definition,
  con.convalidated as validated
from pg_constraint con
join pg_class t on t.oid = con.conrelid
join pg_namespace n on n.oid = t.relnamespace
where n.nspname = 'public'
  and t.relname = 'providers'
  and con.conname ilike '%description%';
