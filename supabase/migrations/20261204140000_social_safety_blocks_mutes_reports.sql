-- Marcou Social — Issue #103: bloquear, silenciar e denunciar.
-- Segue o contrato `docs/CONTRATO-DOMINIO-MARCOU-SOCIAL.md` §4.4 (bloqueio
-- pessoal direcional ≠ sanção de plataforma) e §5 (denúncia autenticada sem
-- expor o denunciante):
--   * bloqueio é aplicado NO SERVIDOR: follow, reação e comentário entre
--     partes com bloqueio em qualquer direção são recusados; reserva ativa
--     existente NUNCA é alterada (fora do escopo do motor);
--   * silêncio (mute) é privado e direcional: NÃO restringe ações do outro —
--     a filtragem de leitura acontece nas superfícies do visualizador
--     (#94/#95); nada de leitura entre contas;
--   * denúncia é INSERT-only para authenticated: a fila é exclusiva de
--     service_role (#105 consome); referência sobrevive à remoção do post
--     (`post_id` set null, `reported_provider_id` preservado para auditoria);
--   * idempotência em toda ação repetida; denúncia única por (usuário, post).
-- Aditivo e reversível: três tabelas novas + atualização in-place de três
-- funções existentes (follow/reaction/comment) para incluir o enforcement.

-- ---------------------------------------------------------------------------
-- social_blocks: bloqueio pessoal direcional (contrato §4.4)
-- ---------------------------------------------------------------------------
create table public.social_blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint social_blocks_no_self check (blocker_id <> blocked_id)
);

create index social_blocks_blocked_idx
  on public.social_blocks (blocked_id, blocker_id);

-- ---------------------------------------------------------------------------
-- social_mutes: silêncio privado direcional (sem efeito sobre ações do outro)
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
-- social_reports: denúncia com anonimato do denunciante por construção
-- ---------------------------------------------------------------------------
create table public.social_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users (id) on delete cascade,
  post_id uuid references public.social_posts (id) on delete set null,
  reported_provider_id uuid references public.providers (id) on delete set null,
  reason text not null
    check (reason in ('spam', 'harassment', 'inappropriate_content', 'impersonation', 'other')),
  details text
    check (details is null or char_length(btrim(details)) between 1 and 500),
  status text not null default 'open'
    check (status in ('open', 'under_review', 'resolved', 'dismissed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint social_reports_target_required
    check (post_id is not null or reported_provider_id is not null)
);

create unique index social_reports_reporter_post_unique
  on public.social_reports (reporter_id, post_id);

create index social_reports_queue_idx
  on public.social_reports (status, created_at desc);

create index social_reports_post_idx
  on public.social_reports (post_id);

-- ---------------------------------------------------------------------------
-- Helper de enforcement: par com bloqueio em QUALQUER direção. Usado apenas
-- dentro de funções security definer (não expõe "estou bloqueado?" ao cliente).
-- ---------------------------------------------------------------------------
create or replace function public.social_accounts_blocked(p_a uuid, p_b uuid)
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
grant execute on function public.social_accounts_blocked(uuid, uuid) to service_role;

-- Par (post, usuário) com bloqueio em qualquer direção contra o dono do post.
-- Usado dentro das policies de INSERT (security invoker não enxerga o post
-- alheio, então o helper definer é obrigatório para a via direta de tabela
-- também respeitar o bloqueio) e disponível às RPCs.
create or replace function public.social_post_pair_blocked(
  p_post_id uuid,
  p_user uuid
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.social_posts sp
    join public.providers p on p.id = sp.provider_id
    join public.social_blocks sb
      on (sb.blocker_id = p.owner_id and sb.blocked_id = p_user)
      or (sb.blocker_id = p_user and sb.blocked_id = p.owner_id)
    where sp.id = p_post_id
  );
$$;

revoke all on function public.social_post_pair_blocked(uuid, uuid) from public;
revoke execute on function public.social_post_pair_blocked(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.social_post_pair_blocked(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- social_follow_allowed (#92) ganha o enforcement de bloqueio: o ponto único
-- de decisão prometido na migration anterior — nenhuma RPC de follow muda.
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
      and not exists (
        select 1 from public.social_blocks sb
        where (sb.blocker_id = p.owner_id and sb.blocked_id = p_follower)
           or (sb.blocker_id = p_follower and sb.blocked_id = p.owner_id)
      )
  );
$$;

revoke all on function public.social_follow_allowed(uuid, uuid) from public;
revoke execute on function public.social_follow_allowed(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.social_follow_allowed(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Reações e comentários (#90) passam a recusar par com bloqueio em qualquer
-- direção. A mensagem é idêntica à de post indisponível — não revela se a
-- recusa veio do estado de publicação ou do bloqueio.
-- ---------------------------------------------------------------------------
create or replace function public.toggle_social_reaction(
  p_post_id uuid,
  p_kind text default 'like'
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
  v_active boolean;
  v_count integer;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if p_kind is null or p_kind <> 'like' then
    raise exception 'tipo de reação não suportado';
  end if;

  if not public.social_post_is_engageable(p_post_id) then
    raise exception 'publicação não disponível para reação';
  end if;

  select p.owner_id into v_owner
    from public.social_posts sp
    join public.providers p on p.id = sp.provider_id
   where sp.id = p_post_id;

  if v_owner is not null
     and public.social_accounts_blocked(v_user, v_owner) then
    raise exception 'publicação não disponível para reação';
  end if;

  delete from public.social_reactions
   where post_id = p_post_id and user_id = v_user and kind = p_kind;

  if not found then
    insert into public.social_reactions (post_id, user_id, kind)
    values (p_post_id, v_user, p_kind)
    on conflict (post_id, user_id, kind) do nothing;
  end if;

  select exists (
    select 1 from public.social_reactions
     where post_id = p_post_id and user_id = v_user and kind = p_kind
  ) into v_active;

  select like_count into v_count
    from public.social_posts where id = p_post_id;

  return jsonb_build_object('active', v_active, 'likeCount', coalesce(v_count, 0));
end;
$$;

create or replace function public.add_social_comment(p_post_id uuid, p_body text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_body text := btrim(coalesce(p_body, ''));
  v_owner uuid;
  v_comment_id uuid;
  v_count integer;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if char_length(v_body) < 1 or char_length(v_body) > 600 then
    raise exception 'comentário deve ter entre 1 e 600 caracteres';
  end if;

  if not public.social_post_is_engageable(p_post_id) then
    raise exception 'publicação não disponível para comentar';
  end if;

  select p.owner_id into v_owner
    from public.social_posts sp
    join public.providers p on p.id = sp.provider_id
   where sp.id = p_post_id;

  if v_owner is not null
     and public.social_accounts_blocked(v_user, v_owner) then
    raise exception 'publicação não disponível para comentar';
  end if;

  insert into public.social_comments (post_id, user_id, body)
  values (p_post_id, v_user, v_body)
  returning id into v_comment_id;

  select comment_count into v_count
    from public.social_posts where id = p_post_id;

  return jsonb_build_object('commentId', v_comment_id, 'commentCount', coalesce(v_count, 0));
end;
$$;

revoke all on function public.toggle_social_reaction(uuid, text) from public;
revoke execute on function public.toggle_social_reaction(uuid, text)
  from public, anon, authenticated;
grant execute on function public.toggle_social_reaction(uuid, text) to authenticated;

revoke all on function public.add_social_comment(uuid, text) from public;
revoke execute on function public.add_social_comment(uuid, text)
  from public, anon, authenticated;
grant execute on function public.add_social_comment(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- RPCs de bloqueio e silêncio (idempotentes; ator sempre auth.uid()).
-- Bloquear remove follows existentes entre as partes (decisão de produto
-- documentada): o contrato proíbe "seguir" entre bloqueados, e seguir não é
-- dado a preservar (diferente de reserva ativa, que nunca é alterada).
-- ---------------------------------------------------------------------------
create or replace function public.block_social_account(p_account uuid)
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

  if p_account is null or p_account = v_user then
    raise exception 'conta inválida para bloqueio';
  end if;

  if not exists (select 1 from auth.users u where u.id = p_account) then
    raise exception 'conta não encontrada para bloqueio';
  end if;

  insert into public.social_blocks (blocker_id, blocked_id)
  values (v_user, p_account)
  on conflict (blocker_id, blocked_id) do nothing;

  delete from public.social_follows f
   where (f.follower_id = v_user
          and f.provider_id in (
            select p.id from public.providers p where p.owner_id = p_account))
      or (f.follower_id = p_account
          and f.provider_id in (
            select p.id from public.providers p where p.owner_id = v_user));

  return jsonb_build_object('blocked', true);
end;
$$;

create or replace function public.unblock_social_account(p_account uuid)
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

  delete from public.social_blocks
   where blocker_id = v_user and blocked_id = p_account;

  return jsonb_build_object('blocked', false);
end;
$$;

create or replace function public.mute_social_account(p_account uuid)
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

  if p_account is null or p_account = v_user then
    raise exception 'conta inválida para silêncio';
  end if;

  if not exists (select 1 from auth.users u where u.id = p_account) then
    raise exception 'conta não encontrada para silêncio';
  end if;

  insert into public.social_mutes (muter_id, muted_id)
  values (v_user, p_account)
  on conflict (muter_id, muted_id) do nothing;

  return jsonb_build_object('muted', true);
end;
$$;

create or replace function public.unmute_social_account(p_account uuid)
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

  delete from public.social_mutes
   where muter_id = v_user and muted_id = p_account;

  return jsonb_build_object('muted', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Denúncia de publicação: ator sempre auth.uid(); provider derivado no
-- servidor; motivo no catálogo; detalhe opcional 1–500; única por
-- (denunciante, post) — repetição devolve a denúncia existente sem criar
-- segunda linha (confirmação ao denunciante sem tempestade).
-- ---------------------------------------------------------------------------
create or replace function public.report_social_post(
  p_post_id uuid,
  p_reason text,
  p_details text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_details text := case when p_details is null then null else btrim(p_details) end;
  v_provider uuid;
  v_existing uuid;
  v_report_id uuid;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if not public.social_post_is_engageable(p_post_id) then
    raise exception 'publicação não disponível para denúncia';
  end if;

  if p_reason not in ('spam', 'harassment', 'inappropriate_content', 'impersonation', 'other') then
    raise exception 'motivo de denúncia não suportado';
  end if;

  if v_details is not null
     and (char_length(v_details) < 1 or char_length(v_details) > 500) then
    raise exception 'detalhes da denúncia devem ter entre 1 e 500 caracteres';
  end if;

  select sp.provider_id into v_provider
    from public.social_posts sp
   where sp.id = p_post_id;

  insert into public.social_reports
    (reporter_id, post_id, reported_provider_id, reason, details)
  values (v_user, p_post_id, v_provider, p_reason, v_details)
  on conflict (reporter_id, post_id) do nothing
  returning id into v_report_id;

  if v_report_id is null then
    select id into v_existing
      from public.social_reports
     where reporter_id = v_user and post_id = p_post_id;
    return jsonb_build_object('reportId', v_existing, 'alreadyReported', true);
  end if;

  return jsonb_build_object('reportId', v_report_id, 'alreadyReported', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS: nenhuma política para anon; toda escrita deriva o ator de auth.uid().
-- ---------------------------------------------------------------------------
alter table public.social_blocks enable row level security;
alter table public.social_mutes enable row level security;
alter table public.social_reports enable row level security;

-- Policies de INSERT das tabelas de engajamento (#90) ganham o enforcement
-- de bloqueio — a via direta de tabela (PostgREST) não pode contornar a RPC.
-- RESTRICTIVE: soma-se (AND) às policies permissive existentes; nada de
-- permissão nova é criado, apenas uma condição adicional obrigatória.
create policy social_reactions_pair_not_blocked
  on public.social_reactions as restrictive for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and not public.social_post_pair_blocked(post_id, (select auth.uid()))
  );

create policy social_comments_pair_not_blocked
  on public.social_comments as restrictive for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and not public.social_post_pair_blocked(post_id, (select auth.uid()))
  );

create policy social_blocks_owner_select
  on public.social_blocks for select to authenticated
  using (blocker_id = (select auth.uid()));

create policy social_blocks_owner_insert
  on public.social_blocks for insert to authenticated
  with check (blocker_id = (select auth.uid()));

create policy social_blocks_owner_delete
  on public.social_blocks for delete to authenticated
  using (blocker_id = (select auth.uid()));

create policy social_mutes_owner_select
  on public.social_mutes for select to authenticated
  using (muter_id = (select auth.uid()));

create policy social_mutes_owner_insert
  on public.social_mutes for insert to authenticated
  with check (muter_id = (select auth.uid()));

create policy social_mutes_owner_delete
  on public.social_mutes for delete to authenticated
  using (muter_id = (select auth.uid()));

-- Denúncia: INSERT-only para authenticated (fila invisível ao cliente — o
-- denunciado não descobre o denunciante por nenhuma via de API).
create policy social_reports_reporter_insert
  on public.social_reports for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and public.social_post_is_engageable(post_id)
  );

-- ---------------------------------------------------------------------------
-- Privilégios mínimos (a matriz de privileges-check valida).
-- ---------------------------------------------------------------------------
revoke all on table public.social_blocks from public, anon, authenticated;
revoke all on table public.social_mutes from public, anon, authenticated;
revoke all on table public.social_reports from public, anon, authenticated;

grant select, insert, delete on table public.social_blocks to authenticated;
grant select, insert, delete on table public.social_mutes to authenticated;
grant insert on table public.social_reports to authenticated;

grant all on table public.social_blocks to service_role;
grant all on table public.social_mutes to service_role;
grant all on table public.social_reports to service_role;

-- ---------------------------------------------------------------------------
-- Grants das RPCs novas.
-- ---------------------------------------------------------------------------
revoke all on function public.block_social_account(uuid) from public;
revoke execute on function public.block_social_account(uuid)
  from public, anon, authenticated;
grant execute on function public.block_social_account(uuid) to authenticated;

revoke all on function public.unblock_social_account(uuid) from public;
revoke execute on function public.unblock_social_account(uuid)
  from public, anon, authenticated;
grant execute on function public.unblock_social_account(uuid) to authenticated;

revoke all on function public.mute_social_account(uuid) from public;
revoke execute on function public.mute_social_account(uuid)
  from public, anon, authenticated;
grant execute on function public.mute_social_account(uuid) to authenticated;

revoke all on function public.unmute_social_account(uuid) from public;
revoke execute on function public.unmute_social_account(uuid)
  from public, anon, authenticated;
grant execute on function public.unmute_social_account(uuid) to authenticated;

revoke all on function public.report_social_post(uuid, text, text) from public;
revoke execute on function public.report_social_post(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.report_social_post(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Comentários de catálogo
-- ---------------------------------------------------------------------------
comment on table public.social_blocks is
  'Bloqueio pessoal direcional (contrato §4.4); enforcement server-side em follow/reação/comentário; nunca altera reserva ativa.';
comment on table public.social_mutes is
  'Silêncio privado direcional; sem efeito sobre ações do outro; filtragem de leitura nas superfícies do visualizador (#94/#95).';
comment on table public.social_reports is
  'Fila de denúncias; INSERT-only para authenticated; leitura exclusiva de service_role (#105); post_id pode virar null com referência ao provider preservada.';
comment on function public.social_accounts_blocked(uuid, uuid) is
  'Par com bloqueio em qualquer direção; uso interno de funções definer (não exposto ao cliente).';
comment on function public.report_social_post(uuid, text, text) is
  'Denúncia única por (denunciante, post); retorna {reportId, alreadyReported}; nunca expõe identidade de terceiros.';
