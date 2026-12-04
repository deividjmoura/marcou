-- Marcou Social — Issue #103: bloquear, silenciar e denunciar.
-- Evolui o engajamento (#90, 20261204100000) e as listas (#92,
-- 20261204130000) SEM alterar tabelas existentes: três tabelas novas com RLS,
-- a extensão prevista do ponto único de decisão de follow
-- (`social_follow_allowed`) e a redefinição da RPC do feed com filtro de
-- bloqueio/mute do espectador autenticado.
--
-- Contrato e privacidade (docs/SCHEMA-SEGURANCA-SOCIAL.md):
--   * bloqueio é simétrico para conteúdo social: nenhuma das contas vê o
--     feed do outro e nenhuma pode seguir o outro; quem bloqueou enxerga os
--     próprios registros, o bloqueado não descobre por nenhuma consulta;
--   * mute é assimétrico e silencioso: quem silenciou deixa de ver o
--     conteúdo do outro, sem que o outro descubra e sem afetar follow;
--   * denúncia preserva a referência do alvo mesmo após remoção do alvo
--     (sem FK intersetorial), é idempotente enquanto aberta (índice único
--     parcial) e a identidade do denunciante não sai por nenhuma RPC — a
--     fila de moderação é leitura exclusiva de service_role (#105);
--   * reservas ativas entre bloqueados NÃO são afetadas por esta migration:
--     política explícita documentada no docs (motor de reservas fora do
--     escopo desta issue).
-- Aditivo e reversível: rollback = drop das 3 tabelas + das funções novas e
-- rederivação de social_follow_allowed/get_public_social_feed conforme as
-- migrations #90/#92.

-- ---------------------------------------------------------------------------
-- social_blocks: bloqueio direcional entre contas (enforcement é o par)
-- ---------------------------------------------------------------------------
create table public.social_blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint social_blocks_no_self check (blocker_id <> blocked_id)
);

-- Lookup simétrico (bloqueio em qualquer direção bloqueia o par).
create index social_blocks_blocked_idx
  on public.social_blocks (blocked_id, blocker_id);

-- ---------------------------------------------------------------------------
-- social_mutes: silêncio assimétrico e silencioso (só o muter decide)
-- ---------------------------------------------------------------------------
create table public.social_mutes (
  muter_id uuid not null references auth.users (id) on delete cascade,
  muted_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (muter_id, muted_id),
  constraint social_mutes_no_self check (muter_id <> muted_id)
);

create index social_mutes_muted_idx
  on public.social_mutes (muted_id, muter_id);

-- ---------------------------------------------------------------------------
-- social_reports: denúncia por referência segura, idempotente enquanto aberta
-- ---------------------------------------------------------------------------
create table public.social_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users (id) on delete cascade,
  target_kind text not null
    check (target_kind in ('profile', 'post', 'comment', 'review', 'message')),
  -- Referência segura: sem FK intersetorial de propósito — a referência fica
  -- preservada para auditoria mesmo após remoção do alvo (retenção).
  target_id uuid not null,
  reason text not null
    check (reason in ('spam', 'harassment', 'inappropriate_content', 'impersonation', 'other')),
  description text
    check (description is null or char_length(btrim(description)) between 1 and 1000),
  status text not null default 'open'
    check (status in ('open', 'in_review', 'resolved', 'dismissed')),
  created_at timestamptz not null default now()
);

-- Tempestade de denúncia: uma denúncia aberta por (autor, alvo). Repetir
-- retorna a existente (RPC idempotente); após resolvida, o mesmo par pode
-- denunciar de novo com novos fatos.
create unique index social_reports_open_unique
  on public.social_reports (reporter_id, target_kind, target_id)
  where status = 'open';

-- Fila de moderação (#105) consulta por alvo e status.
create index social_reports_target_idx
  on public.social_reports (target_kind, target_id, status);

-- ---------------------------------------------------------------------------
-- Helper simétrico de bloqueio — lê social_blocks em qualquer direção.
-- Ponto de entrada único para enforcement em follow/feed/consultas futuras.
-- ---------------------------------------------------------------------------
create or replace function public.social_accounts_blocked(
  p_a uuid,
  p_b uuid
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.social_blocks
     where (blocker_id = p_a and blocked_id = p_b)
        or (blocker_id = p_b and blocked_id = p_a)
  );
$$;

revoke all on function public.social_accounts_blocked(uuid, uuid) from public;
revoke execute on function public.social_accounts_blocked(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.social_accounts_blocked(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Extensão prevista pela #92: follow agora exige ausência de bloqueio entre
-- as contas (qualquer direção). Assinatura e grants idênticos — nenhuma RPC
-- de follow muda.
-- ---------------------------------------------------------------------------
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
      and not public.social_accounts_blocked(p_follower, p.owner_id)
  );
$$;

revoke all on function public.social_follow_allowed(uuid, uuid) from public;
revoke execute on function public.social_follow_allowed(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.social_follow_allowed(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Feed público com filtro do espectador autenticado: posts de contas com
-- bloqueio (qualquer direção) ou silenciadas pelo espectador saem da página.
-- Anônimo (p_viewer null) continua vendo tudo — comportamento observável da
-- #90 é preservado para quem não está autenticado. Assinatura anterior é
-- substituída; os defaults mantêm chamadas de 1 a 3 argumentos válidas.
-- ---------------------------------------------------------------------------
drop function public.get_public_social_feed(uuid, text, integer);

create or replace function public.get_public_social_feed(
  p_cursor uuid default null,
  p_category text default null,
  p_limit integer default 12,
  p_viewer uuid default null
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
      and (
        p_viewer is null
        or (
          not public.social_accounts_blocked(p_viewer, p.owner_id)
          and not exists (
            select 1 from public.social_mutes m
             where m.muter_id = p_viewer and m.muted_id = p.owner_id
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

revoke all on function public.get_public_social_feed(uuid, text, integer, uuid) from public;
grant execute on function public.get_public_social_feed(uuid, text, integer, uuid)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- toggle_social_block: idempotente (chamar de novo desfaz), sem auto-bloqueio.
-- Não apaga follows existentes nem reservas — documentado no docs; o
-- enforcement acontece nas consultas (feed/follow), não por cascade.
-- ---------------------------------------------------------------------------
create or replace function public.toggle_social_block(p_blocked_account uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_blocked boolean;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if p_blocked_account is null or p_blocked_account = v_user then
    raise exception 'não é possível bloquear a própria conta';
  end if;

  if not exists (
    select 1 from auth.users u where u.id = p_blocked_account
  ) then
    raise exception 'conta não encontrada';
  end if;

  delete from public.social_blocks
   where blocker_id = v_user and blocked_id = p_blocked_account;

  if not found then
    insert into public.social_blocks (blocker_id, blocked_id)
    values (v_user, p_blocked_account)
    on conflict (blocker_id, blocked_id) do nothing;
  end if;

  select exists (
    select 1 from public.social_blocks
     where blocker_id = v_user and blocked_id = p_blocked_account
  ) into v_blocked;

  return jsonb_build_object('blocked', v_blocked);
end;
$$;

revoke all on function public.toggle_social_block(uuid) from public;
revoke execute on function public.toggle_social_block(uuid)
  from public, anon, authenticated;
grant execute on function public.toggle_social_block(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- set_social_mute: explícito (não é toggle) para caber em interruptor de UI;
-- idempotente em qualquer estado. Assimétrico: o mutado não descobre.
-- ---------------------------------------------------------------------------
create or replace function public.set_social_mute(
  p_muted_account uuid,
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
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if p_muted_account is null or p_muted_account = v_user then
    raise exception 'não é possível silenciar a própria conta';
  end if;

  if not exists (
    select 1 from auth.users u where u.id = p_muted_account
  ) then
    raise exception 'conta não encontrada';
  end if;

  if p_muted then
    insert into public.social_mutes (muter_id, muted_id)
    values (v_user, p_muted_account)
    on conflict (muter_id, muted_id) do nothing;
  else
    delete from public.social_mutes
     where muter_id = v_user and muted_id = p_muted_account;
  end if;

  return jsonb_build_object(
    'muted',
    exists (
      select 1 from public.social_mutes
       where muter_id = v_user and muted_id = p_muted_account
    )
  );
end;
$$;

revoke all on function public.set_social_mute(uuid, boolean) from public;
revoke execute on function public.set_social_mute(uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.set_social_mute(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- create_social_report: motivo normalizado, descrição opcional (≤1000),
-- idempotente enquanto houver denúncia aberta do mesmo autor para o alvo.
-- Avaliação (#102) e mensagem (#100) ainda não têm tabela: alvo desse tipo
-- responde 'alvo indisponível para denúncia' em vez de fingir registro.
-- ---------------------------------------------------------------------------
create or replace function public.create_social_report(
  p_target_kind text,
  p_target_id uuid,
  p_reason text,
  p_description text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_description text;
  v_existing record;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if p_target_kind not in ('profile', 'post', 'comment', 'review', 'message') then
    raise exception 'tipo de alvo não suportado';
  end if;

  if p_reason not in ('spam', 'harassment', 'inappropriate_content', 'impersonation', 'other') then
    raise exception 'motivo não suportado';
  end if;

  v_description := nullif(btrim(coalesce(p_description, '')), '');
  if v_description is not null and char_length(v_description) > 1000 then
    raise exception 'descrição excede o limite';
  end if;

  if p_target_kind = 'profile' then
    if not exists (select 1 from public.providers pr where pr.id = p_target_id) then
      raise exception 'alvo não encontrado';
    end if;
  elsif p_target_kind = 'post' then
    if not exists (select 1 from public.social_posts sp where sp.id = p_target_id) then
      raise exception 'alvo não encontrado';
    end if;
  elsif p_target_kind = 'comment' then
    if not exists (select 1 from public.social_comments sc where sc.id = p_target_id) then
      raise exception 'alvo não encontrado';
    end if;
  else
    raise exception 'alvo indisponível para denúncia';
  end if;

  select id, status into v_existing
    from public.social_reports
   where reporter_id = v_user
     and target_kind = p_target_kind
     and target_id = p_target_id
     and status = 'open'
   limit 1;

  if found then
    return jsonb_build_object('reportId', v_existing.id, 'status', v_existing.status);
  end if;

  insert into public.social_reports (reporter_id, target_kind, target_id, reason, description)
  values (v_user, p_target_kind, p_target_id, p_reason, v_description)
  on conflict do nothing;

  select id, status into v_existing
    from public.social_reports
   where reporter_id = v_user
     and target_kind = p_target_kind
     and target_id = p_target_id
     and status = 'open'
   limit 1;

  return jsonb_build_object('reportId', v_existing.id, 'status', v_existing.status);
end;
$$;

revoke all on function public.create_social_report(text, uuid, text, text) from public;
revoke execute on function public.create_social_report(text, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.create_social_report(text, uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- get_my_social_reports: confirmação ao denunciante (critério de aceite).
-- Somente as denúncias do próprio titular; a fila completa é service_role.
-- ---------------------------------------------------------------------------
create or replace function public.get_my_social_reports(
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
  v_rows jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'autenticação necessária';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id, 'targetKind', r.target_kind, 'targetId', r.target_id,
        'reason', r.reason, 'status', r.status, 'createdAt', r.created_at
      ) order by r.created_at desc
    ), '[]'::jsonb)
  into v_rows
  from (
    select id, target_kind, target_id, reason, status, created_at
      from public.social_reports
     where reporter_id = (select auth.uid())
     order by created_at desc
     limit v_limit
  ) r;

  return jsonb_build_object('items', v_rows);
end;
$$;

revoke all on function public.get_my_social_reports(integer) from public;
revoke execute on function public.get_my_social_reports(integer)
  from public, anon, authenticated;
grant execute on function public.get_my_social_reports(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- RLS: o titular enxerga e manipula só os próprios registros. O bloqueado
-- não tem nenhuma política que revele quem bloqueou; denúncia não tem
-- UPDATE/DELETE do autor (retenção/trilha — moderação via service_role #105).
-- ---------------------------------------------------------------------------
revoke all on table public.social_blocks from public, anon, authenticated;
revoke all on table public.social_mutes from public, anon, authenticated;
revoke all on table public.social_reports from public, anon, authenticated;

grant select, insert, delete on table public.social_blocks to authenticated;
grant select, insert, delete on table public.social_mutes to authenticated;
grant select, insert on table public.social_reports to authenticated;

grant all on table public.social_blocks to service_role;
grant all on table public.social_mutes to service_role;
grant all on table public.social_reports to service_role;

alter table public.social_blocks enable row level security;
alter table public.social_mutes enable row level security;
alter table public.social_reports enable row level security;

create policy social_blocks_owner_select on public.social_blocks
  for select to authenticated
  using (blocker_id = auth.uid());
create policy social_blocks_owner_insert on public.social_blocks
  for insert to authenticated
  with check (blocker_id = auth.uid());
create policy social_blocks_owner_delete on public.social_blocks
  for delete to authenticated
  using (blocker_id = auth.uid());

create policy social_mutes_owner_select on public.social_mutes
  for select to authenticated
  using (muter_id = auth.uid());
create policy social_mutes_owner_insert on public.social_mutes
  for insert to authenticated
  with check (muter_id = auth.uid());
create policy social_mutes_owner_delete on public.social_mutes
  for delete to authenticated
  using (muter_id = auth.uid());

create policy social_reports_owner_select on public.social_reports
  for select to authenticated
  using (reporter_id = auth.uid());
create policy social_reports_owner_insert on public.social_reports
  for insert to authenticated
  with check (reporter_id = auth.uid());
