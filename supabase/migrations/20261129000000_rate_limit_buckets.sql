-- G2/D9 — rate limiting server-side por janela fixa, contador atômico no banco.
--
-- Por que no PostgreSQL e não em memória: a aplicação roda em funções
-- serverless (Netlify/Next), onde cada instância tem memória própria. Um
-- contador em memória não limita nada de forma consistente entre instâncias.
-- O banco já é dependência de runtime e oferece o único contador compartilhado
-- disponível sem provisionar serviço externo (Upstash/Redis/Netlify Edge).
--
-- Privacidade: a tabela nunca guarda IP, e-mail ou telefone em claro. O
-- servidor envia apenas `subject_hash` (HMAC-SHA256 hex do sujeito), que
-- também precisa ser usado para investigar abuso: não é reversível por si.
--
-- Acesso: nenhuma política de RLS (nega tudo por padrão) e privilégios
-- revogados de anon/authenticated. Somente `service_role` (servidor) lê,
-- escreve e executa as RPCs. Clientes nunca conseguem zerar o próprio
-- contador nem enumerar buckets.

begin;

create table if not exists public.rate_limit_buckets (
  bucket text not null,
  subject_hash text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  updated_at timestamptz not null default now(),
  constraint rate_limit_buckets_bucket_format
    check (bucket ~ '^[a-z][a-z0-9_.]{1,63}$'),
  constraint rate_limit_buckets_subject_format
    check (subject_hash ~ '^[0-9a-f]{64}$'),
  constraint rate_limit_buckets_hits_nonnegative
    check (hits >= 0),
  primary key (bucket, subject_hash, window_start)
);

create index if not exists rate_limit_buckets_window_idx
  on public.rate_limit_buckets (window_start);

alter table public.rate_limit_buckets enable row level security;

revoke all on table public.rate_limit_buckets from public, anon, authenticated;
grant all on table public.rate_limit_buckets to service_role;

-- Incremento atômico de uma janela fixa. O INSERT .. ON CONFLICT DO UPDATE
-- garante que chamadas concorrentes do mesmo sujeito não percam contagem
-- (o UPDATE serializa na linha). Retorna:
--   allowed              — se a requisição atual está dentro do limite;
--   remaining            — tentativas restantes na janela (mínimo 0);
--   retry_after_seconds  — segundos até a próxima janela, para Retry-After.
create or replace function public.consume_rate_limit(
  p_bucket text,
  p_subject_hash text,
  p_limit integer,
  p_window_seconds integer
)
returns table (
  allowed boolean,
  remaining integer,
  retry_after_seconds integer
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_window_start timestamptz;
  v_window_end timestamptz;
  v_hits integer;
begin
  -- Entradas inválidas falham alto e claro: nunca viram "permitido" por engano.
  if p_bucket is null or p_bucket !~ '^[a-z][a-z0-9_.]{1,63}$' then
    raise exception 'invalid_rate_limit_bucket' using errcode = 'P0001';
  end if;
  if p_subject_hash is null or p_subject_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_rate_limit_subject' using errcode = 'P0001';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100000 then
    raise exception 'invalid_rate_limit_limit' using errcode = 'P0001';
  end if;
  if p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'invalid_rate_limit_window' using errcode = 'P0001';
  end if;

  -- Janela fixa alinhada ao epoch: previsível, barata e suficiente para
  -- proteger autenticação e criação de reservas. Não é um token bucket.
  v_window_start := to_timestamp(
    floor(extract(epoch from clock_timestamp()) / p_window_seconds) * p_window_seconds
  );
  v_window_end := v_window_start + make_interval(secs => p_window_seconds);

  insert into public.rate_limit_buckets as bucket
    (bucket, subject_hash, window_start, hits, updated_at)
  values
    (p_bucket, p_subject_hash, v_window_start, 1, now())
  on conflict (bucket, subject_hash, window_start)
  do update set
    hits = bucket.hits + 1,
    updated_at = now()
  returning bucket.hits into v_hits;

  allowed := v_hits <= p_limit;
  remaining := greatest(p_limit - v_hits, 0);
  retry_after_seconds := greatest(
    ceil(extract(epoch from (v_window_end - clock_timestamp())))::integer,
    1
  );
  return next;
end;
$$;

revoke all on function public.consume_rate_limit(text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, text, integer, integer)
  to service_role;

-- Limpeza idempotente de janelas antigas. O cron interno chama esta função;
-- sem ela a tabela cresceria indefinidamente.
create or replace function public.prune_rate_limit_buckets(
  p_retention_seconds integer default 86400
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_deleted integer;
begin
  if p_retention_seconds is null
     or p_retention_seconds < 60
     or p_retention_seconds > 2592000 then
    raise exception 'invalid_rate_limit_retention' using errcode = 'P0001';
  end if;

  delete from public.rate_limit_buckets
   where window_start < clock_timestamp()
         - make_interval(secs => p_retention_seconds);

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.prune_rate_limit_buckets(integer)
  from public, anon, authenticated;
grant execute on function public.prune_rate_limit_buckets(integer)
  to service_role;

comment on table public.rate_limit_buckets is
  'Contadores de rate limiting por (bucket, hash do sujeito, janela). Só service_role; nenhum dado pessoal em claro.';
comment on function public.consume_rate_limit(text, text, integer, integer) is
  'Incrementa a janela fixa e informa allowed/remaining/retry_after_seconds. Uso exclusivo do servidor.';
comment on function public.prune_rate_limit_buckets(integer) is
  'Remove janelas de rate limiting mais antigas que o período de retenção (60s..30d).';

commit;
