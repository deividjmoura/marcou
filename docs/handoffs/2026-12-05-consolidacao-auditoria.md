# Handoff de Consolidação Técnica e Segurança — 2026-12-05

> **Branch consolidada:** `arena/cb890fb0-marcou` (a partir de `main` @ `5af1a1f`)
> **Escopo:** Auditoria ponta a ponta, resolução integral dos achados críticos/altos/médios, unificação limpa das PRs abertas (`#130`, `#178`, `#179`, `#197`, `#198`, `#199`, `#201`, `#206`), encerramento das PRs incompatíveis do Dependabot (`#183`–`#189`) e preparação para o próximo ciclo com banco remoto / staging.

---

## 1. Resumo Executivo do que foi Entregue

| Commit / Frente | Achados / PRs | Resumo Técnico |
| --- | --- | --- |
| Guardrails & Dependabot | `#197`, `#183`–`#189` | Fixação formal de `peornypgltuueubmsucm` (`sa-east-1`) como produção intocável sem autorização explícita (`docs/AMBIENTES-SUPABASE.md`, `docs/AUDITORIA-PRODUCAO-RECONCILIACAO-2026-12-04.md`); agrupamento `minor`/`patch` e bloqueio de saltos `semver-major` em `.github/dependabot.yml`. |
| Identidade, Origem & Privacidade Pública | `CRIT-02`, `#130`, `#179` | Vinculação criptográfica/build-time da origem de Deploy Preview (`MARCOU_AUTH_DEPLOY_CONTEXT` / `MARCOU_AUTH_DEPLOY_PRIME_URL`); projeção pública explícita sem `owner_id` em `/p/[slug]`; handles reservados (`RESERVED_PROVIDER_SLUGS`); prévia privada rotulada quando o titular visita seu próprio perfil não publicado (visitantes recebem `404`). |
| Segurança Social & Bloqueio Bidirecional | `CRIT-01`, `#198` | Migration `20261205010000_social_block_enforcement.sql`: bloqueio simétrico em `social_post_is_engageable` (curtir, salvar, comentar), políticas RLS `AS RESTRICTIVE` contra bypass via PostgREST em `social_follows`/`social_reactions`/`social_saves`/`social_comments`, desfazer follows bilaterais ao bloquear e filtragem em todas as leituras públicas para espectadores autenticados. |
| Pipeline de Mídia, OCR, Posts & Serviços | `ALTO-02`, `ALTO-04`, `#178`, `#199`, `#201`, `#206` | Migrations `20261205020000` (`cover_path`, `requires_image`, pastas `optimized/`), `20261205030000` (revogação de escrita direta em `social_post_media`/`social-media`, ledger `social_media_objects`, RPCs `reserve/attach/clear/claim/resolve`) e `20261205040000` (`create_social_post`, `get_my_social_provider`, `get_my_social_posts`, `set_social_post_status`, projeção de `serviceId`, `servicePriceCents`, `authorAvatarPath` e tipo `service`); OCR local determinístico (`tesseract.js` + `@tesseract.js-data/por` em `worker_threads`), variantes WebP sem EXIF via `sharp`, pré-seleção `?service=<id>` em `/p/[slug]` e modal nativo `<dialog>` no `/painel`. |
| Rate Limiting Social | `MED-01` | Políticas `social.toggle`, `social.comment`, `social.report`, `social.post` e `social.media` conectadas a `enforceRateLimit` (`public.consume_rate_limit`) em todas as Server Actions sociais (`src/app/social/actions.ts` e `src/app/social/novo/actions.ts`). |
| Sanitização & Paginação de Reservas | `MED-02`, `MED-05` | Erros internos do PostgreSQL sanitizados em `src/server/{services,discovery,bookings}.ts`; feedback estruturado com `useActionState` nas mutações do `/painel`; limite `PANEL_BOOKINGS_LIMIT = 200` (`hasMore`) e paginação `CUSTOMER_BOOKINGS_PAGE_SIZE = 50` + estado de falha explícito em `/meus-agendamentos`. |
| Encerramento LGPD (Conta e Estabelecimento) | `ALTO-03` | Migration `20261205050000_lgpd_account_and_provider_deletion.sql` (`ON DELETE SET NULL`, `provider_name_snapshot`, RPCs server-only `prepare_provider_closure` e `prepare_account_deletion`), módulo `src/server/account-deletion.ts` (limpeza física em `service-images` e `social-media` + `auth.admin.deleteUser`), zona de privacidade com frase de confirmação e rate limit (`account.delete`) em `/minha-conta` + atalho no `/painel`, e harness `scripts/lgpd-deletion-check.mjs`. |

---

## 2. Inventário das Novas Migrations Locais (NÃO aplicadas em remoto)

| Ordem | Arquivo | Escopo |
| --- | --- | --- |
| 33 | `20261205010000_social_block_enforcement.sql` | Enforcement bidirecional de bloqueio social (RPCs + RLS `AS RESTRICTIVE` + listagens). |
| 34 | `20261205020000_provider_cover_and_media_variants.sql` | `providers.cover_path`, `services.requires_image` e políticas de Storage com suporte a `optimized/`. |
| 35 | `20261205030000_social_media_pipeline.sql` | Revogação de escrita direta em `social_post_media`, ledger `social_media_objects` e RPCs de lease/anexo/GC/resolução. |
| 36 | `20261205040000_social_post_creation_and_feed_projection.sql` | Tipo `service`, `create_social_post`, `set_social_post_status`, `get_my_social_*` e projeção completa no feed/detalhe/autor. |
| 37 | `20261205050000_lgpd_account_and_provider_deletion.sql` | Evolução de FKs (`ON DELETE SET NULL`), `provider_name_snapshot` e RPCs server-only `prepare_provider_closure` / `prepare_account_deletion`. |

> **Atenção operacional crítica:** Nenhuma migration (nem as anteriores `26`–`32`, nem as novas `33`–`37`) foi aplicada ao projeto Supabase remoto (`peornypgltuueubmsucm`). Antes de qualquer `supabase db push`, reconcilie o drift documentado em `docs/AUDITORIA-PRODUCAO-RECONCILIACAO-2026-12-04.md` em um projeto **staging** isolado seguindo `docs/RUNBOOK-MIGRATIONS-STAGING.md`.

---

## 3. Verificação Completa Executada Localmente

Todos os gates oficiais do repositório foram executados e aprovados em ambiente limpo (Node 22 LTS + PostgreSQL 18.6 embutido):

- `npm run check:changelog` — estrutura e diff de `CHANGELOG.md` aprovados.
- `npm run migrations:report` — 37 migrations ordenadas sem prefixos duplicados.
- `npm run lint` — 0 erros.
- `npm run typecheck` — 0 erros (`tsc --noEmit`).
- `npm run audit` — 0 falhas, 0 avisos (segredos, guardas `isSupabaseConfigured`, exceções auditadas `server-only` de `service_role`, PKCE `@supabase/ssr`).
- `npm run test:coverage` — 100% dos testes unitários e DOM passando acima dos pisos de cobertura.
- `npm run test:db` — **14 harnesses** em PostgreSQL real aprovados (`db-check`, `social-foundation-check`, `social-engagement-check`, `social-safety-check`, `social-media-check`, `media-reconciliation-check`, `lgpd-deletion-check`, `identity-check`, `discovery-check`, `booking-concurrency`, `calendar-check`, `privileges-check`, `rls-isolation-check`, `rate-limit-check`).
- `npm run build` — build de produção Next.js 16.4 concluído com sucesso.

---

## 4. Próximos Passos Recomendados (Pós-Merge da PR Consolidada)

1. **Provisionar projeto Supabase de Staging isolado** (nunca testar reconciliação direto em `peornypgltuueubmsucm`) e executar o runbook `docs/RUNBOOK-MIGRATIONS-STAGING.md` aplicando e validando as migrations pendentes (`26` a `37`).
2. **Configurar `SUPABASE_SERVICE_ROLE_KEY` e `RATE_LIMIT_HASH_SECRET` na Netlify** (staging/produção) para ativar efetivamente o rate limiting (`consume_rate_limit`), o pipeline de mídia social (`socialMediaAdmin`) e o encerramento LGPD (`account-deletion`).
3. **Agendar no cron (`/api/cron`) a reconciliação periódica de órfãos de mídia** (`claim_social_media_orphans`) assim que `MARCOU_SOCIAL_BACKEND_ENABLED` for ligado em staging.
4. **Habilitar gradualmente `MARCOU_SOCIAL_BACKEND_ENABLED=true`** em staging para validar ponta a ponta upload com OCR, criação de post de serviço com link `?service=<id>`, engajamento, bloqueio simétrico e exclusão LGPD contra o Supabase Storage real.
