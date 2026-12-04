-- Marcou Social — Issue #91: criação real de publicações (texto/serviço).
-- Evolui a fundação (#90) SEM alterar tabelas. A fase atual cobre os tipos que
-- não dependem de mídia (service, news, tip); os tipos com imagem (result,
-- before_after, product, portfolio) entram com o pipeline de upload (#84,
-- Storage assinado). Política de publicação desta fase: o profissional publica
-- diretamente (status 'published') — a moderação (#105) entra como camada
-- própria por cima; 'pending'/'rejected' ficam reservados a ela.
-- O titular do conteúdo é sempre auth.uid() → providers.owner_id (RLS da #90
-- continua sendo a defesa; as RPCs concentram validação de negócio).
--
-- Alargamento deliberado de check: `social_posts_kind_check` (#90) omitia o
-- tipo 'service', que já faz parte do contrato e da UI (kinds.ts/7 tipos).
-- Esta migration devolve o tipo ao check e exige `service_id` quando
-- kind = 'service'. Rollback restaura o check original (ver fim do arquivo).
-- Aditivo e reversível: rollback = drop das 4 funções + check original.

alter table public.social_posts drop constraint social_posts_kind_check;
alter table public.social_posts add constraint social_posts_kind_check
  check (kind in ('result', 'before_after', 'portfolio', 'product', 'news', 'tip', 'service'));
alter table public.social_posts add constraint social_posts_service_kind_needs_service
  check (kind <> 'service' or service_id is not null);
comment on constraint social_posts_service_kind_needs_service on public.social_posts is
  'Publicação do tipo service exige serviço vinculado do próprio prestador (RPC valida ownership).';

-- ---------------------------------------------------------------------------
-- get_my_social_provider: identidade social do profissional logado + serviços
-- ativos para vínculo no compositor (mesma projeção mínima da UI).
-- ---------------------------------------------------------------------------
create or replace function public.get_my_social_provider()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_provider public.providers;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  select * into v_provider
    from public.providers p
   where p.owner_id = v_user
   order by p.created_at asc
   limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'providerId', v_provider.id,
    'slug', v_provider.slug,
    'displayName', v_provider.display_name,
    'isPublished', v_provider.is_published,
    'services', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', s.id, 'name', s.name,
          'durationMinutes', s.duration_minutes, 'priceCents', s.price_cents
        ) order by s.name
      )
      from public.services s
       where s.provider_id = v_provider.id and s.is_active
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_my_social_provider() from public;
revoke execute on function public.get_my_social_provider() from public, anon, authenticated;
grant execute on function public.get_my_social_provider() to authenticated;

-- ---------------------------------------------------------------------------
-- create_social_post: criação real para tipos sem mídia. Validações de
-- negócio centralizadas; checks da tabela (#90) continuam como última defesa.
-- ---------------------------------------------------------------------------
create or replace function public.create_social_post(
  p_kind text,
  p_caption text,
  p_service_id uuid default null,
  p_category_slug text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_provider public.providers;
  v_caption text := btrim(coalesce(p_caption, ''));
  v_kind text := btrim(coalesce(p_kind, ''));
  v_post_id uuid;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  select * into v_provider
    from public.providers p
   where p.owner_id = v_user
   order by p.created_at asc
   limit 1;

  if not found then
    raise exception 'perfil profissional não encontrado para esta conta';
  end if;

  if v_kind not in ('service', 'news', 'tip') then
    raise exception 'tipo não disponível sem mídia (em breve com o pipeline de imagens)';
  end if;

  if char_length(v_caption) < 12 or char_length(v_caption) > 600 then
    raise exception 'legenda deve ter entre 12 e 600 caracteres';
  end if;

  if p_category_slug is not null then
    if not exists (
      select 1 from public.service_categories c
       where c.stable_key = p_category_slug
    ) then
      raise exception 'categoria não encontrada';
    end if;
  end if;

  if p_service_id is not null then
    if not exists (
      select 1 from public.services s
       where s.id = p_service_id
         and s.provider_id = v_provider.id
         and s.is_active
    ) then
      raise exception 'serviço não disponível para vínculo';
    end if;
  end if;

  insert into public.social_posts
    (provider_id, kind, caption, status, service_id, category_slug, published_at)
  values
    (v_provider.id, v_kind, v_caption, 'published', p_service_id, p_category_slug, now())
  returning id into v_post_id;

  return jsonb_build_object('postId', v_post_id, 'status', 'published');
end;
$$;

revoke all on function public.create_social_post(text, text, uuid, text) from public;
revoke execute on function public.create_social_post(text, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.create_social_post(text, text, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- get_my_social_posts: as próprias publicações (todos os status) para gestão
-- no compositor. Projeção mínima, contadores derivados recontáveis.
-- ---------------------------------------------------------------------------
create or replace function public.get_my_social_posts(
  p_limit integer default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
  v_rows jsonb;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', sp.id, 'kind', sp.kind, 'caption', sp.caption,
        'status', sp.status, 'createdAt', sp.created_at,
        'likeCount', sp.like_count, 'commentCount', sp.comment_count
      ) order by sp.created_at desc
    ), '[]'::jsonb)
  into v_rows
  from (
    select sp.id, sp.kind, sp.caption, sp.status, sp.created_at,
           sp.like_count, sp.comment_count
      from public.social_posts sp
      join public.providers p on p.id = sp.provider_id
     where p.owner_id = v_user
     order by sp.created_at desc
     limit v_limit
  ) sp;

  return jsonb_build_object('items', v_rows);
end;
$$;

revoke all on function public.get_my_social_posts(integer) from public;
revoke execute on function public.get_my_social_posts(integer) from public, anon, authenticated;
grant execute on function public.get_my_social_posts(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- set_social_post_status: gestão do próprio conteúdo entre draft/published/
-- archived. 'pending'/'rejected' são estados de moderação (#105), nunca do
-- titular por esta RPC.
-- ---------------------------------------------------------------------------
create or replace function public.set_social_post_status(
  p_post_id uuid,
  p_status text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := (select auth.uid());
  v_provider_id uuid;
  v_current text;
begin
  if v_user is null then
    raise exception 'autenticação necessária';
  end if;

  if p_status not in ('draft', 'published', 'archived') then
    raise exception 'status não disponível para o titular';
  end if;

  select sp.provider_id, sp.status into v_provider_id, v_current
    from public.social_posts sp
    join public.providers p on p.id = sp.provider_id
   where sp.id = p_post_id
     and p.owner_id = v_user
   limit 1;

  if not found then
    raise exception 'publicação não encontrada';
  end if;

  if v_current in ('pending', 'rejected') then
    raise exception 'publicação em moderação não pode ser alterada aqui';
  end if;

  update public.social_posts
     set status = p_status,
         published_at = case
           when p_status = 'published' and published_at is null then now()
           else published_at
         end
   where id = p_post_id;

  return jsonb_build_object('postId', p_post_id, 'status', p_status);
end;
$$;

revoke all on function public.set_social_post_status(uuid, text) from public;
revoke execute on function public.set_social_post_status(uuid, text)
  from public, anon, authenticated;
grant execute on function public.set_social_post_status(uuid, text) to authenticated;

-- Rollback completo (além do drop das funções):
--   drop constraint social_posts_service_kind_needs_service;
--   alter table public.social_posts drop constraint social_posts_kind_check;
--   alter table public.social_posts add constraint social_posts_kind_check
--     check (kind in ('result','before_after','portfolio','product','news','tip'));
