-- G12 — reduz a superfície das RPCs legais: `anon` não precisa executá-las.
--
-- A auditoria de isolamento (`scripts/rls-isolation-check.mjs`) mostrou que
-- `record_legal_acceptances`, `has_current_legal_acceptances` e
-- `get_pending_legal_documents` herdavam EXECUTE de `PUBLIC` (default
-- privileges do Supabase) e, por isso, também respondiam a `anon`.
--
-- Todas as três dependem de `auth.uid()` e só são chamadas por páginas que já
-- exigem sessão (`/consentimento`). Manter `anon` habilitado era apenas
-- superfície extra: a função levantava erro depois, mas a chamada chegava ao
-- banco. Esta migration restringe a execução a `authenticated` e `service_role`.
--
-- Nada muda para usuários logados; nenhuma assinatura, política ou dado é
-- alterado.

begin;

revoke all on function public.record_legal_acceptances(jsonb) from public, anon;
revoke all on function public.has_current_legal_acceptances() from public, anon;
revoke all on function public.get_pending_legal_documents() from public, anon;

grant execute on function public.record_legal_acceptances(jsonb) to authenticated, service_role;
grant execute on function public.has_current_legal_acceptances() to authenticated, service_role;
grant execute on function public.get_pending_legal_documents() to authenticated, service_role;

comment on function public.record_legal_acceptances(jsonb) is
  'Registra aceites do próprio usuário autenticado. anon não executa (G12).';
comment on function public.has_current_legal_acceptances() is
  'Informa se o usuário autenticado aceitou os documentos vigentes. anon não executa (G12).';
comment on function public.get_pending_legal_documents() is
  'Lista documentos pendentes do usuário autenticado. anon não executa (G12).';

commit;
