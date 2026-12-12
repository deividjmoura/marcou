# Changelog

Todas as mudanças funcionais, visuais, estruturais, de segurança ou de banco de
dados do Marcou são registradas neste arquivo.

O formato segue os princípios de [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).
Toda Pull Request com mudanças relevantes deve atualizar a seção `## [Unreleased]`
(consulte [CONTRIBUTING.md](CONTRIBUTING.md)).

## [Unreleased]

### Adicionado

- `GET /api/cron` passa a executar reconciliação limitada de mídias sociais órfãs (`claim_social_media_orphans` + remoção via Storage API), além dos lembretes e da poda de buckets expirados de rate limit. Falhas de manutenção são isoladas e reportadas sem expor diagnósticos internos; a limpeza depende das migrations correspondentes já aplicadas.
- Adicionados pré-check SQL somente-leitura e plano condicionado de reconciliação do histórico/migrations diretamente em produção, respeitando a decisão de não manter staging separado. Nenhum comando Supabase remoto ou alteração no banco de produção foi executado nesta entrega.

### Segurança

- Rate limiting transacional (`public.consume_rate_limit`) aplicado a todas as Server Actions sociais (`src/lib/rate-limit.ts`, `src/app/social/actions.ts` e `src/app/social/novo/actions.ts` — achado `MED-01`): buckets dedicados por sujeito (`IP + userId` com HMAC-SHA256) para interações rápidas (`social.toggle`), comentários (`social.comment`), denúncias (`social.report`), publicações/status (`social.post`) e upload/remoção de mídia com OCR (`social.media`).
- Pipeline obrigatório de mídia e inspeção OCR server-side no Marcou Social (`supabase/migrations/20261205030000_social_media_pipeline.sql`, `src/lib/social/{media-admin,media-policy,media-ocr,media-inspection,media-reconciliation}.ts` e `src/server/media.ts`, preservando e integrando a PR `#201`): revoga escrita direta de `authenticated` em `social_post_media` e elimina as políticas de escrita direta no bucket `social-media`, fechando o bypass de OCR via PostgREST/Storage; toda imagem de publicação passa por normalização WebP sem metadados EXIF/GPS e OCR local determinístico (`tesseract.js` em `worker_threads` com modelo local em português, timeout e quarentena de worker) antes de reservar lease (`reserve_social_media`) e vincular referência (`attach_social_media`) com tombstones de reconciliação (`social_media_objects` + `claim_social_media_orphans`).
- Enforcement bidirecional completo de bloqueio no Marcou Social (`supabase/migrations/20261205010000_social_block_enforcement.sql`, preservando e ampliando a PR `#198`): `social_post_is_engageable` nega curtir, salvar, comentar e listar comentários entre contas bloqueadas; políticas RLS `AS RESTRICTIVE` impedem escrita direta via PostgREST em `social_follows`, `social_reactions`, `social_saves` e `social_comments`; `toggle_social_block` desfaz follows bilaterais existentes ao bloquear; e `get_public_social_comments`, `get_public_provider_followers`, `get_account_following` e `get_social_follow_state` filtram contas bloqueadas para espectadores autenticados.
- Projeção pública explícita (`src/domain/identity/public-provider.ts` e `src/server/public-provider.ts`, preservando a fatia útil da PR `#179`) sem `owner_id` em `/p/[slug]`, validação de handles reservados (`RESERVED_PROVIDER_SLUGS` em `src/domain/identity/slug.ts`), prévia privada rotulada quando o titular acessa seu próprio perfil não publicado (sem exibir widget de reserva quebrado; visitantes continuam recebendo `404`), vinculação de origem de Deploy Preview da Netlify via metadados de build (`MARCOU_AUTH_DEPLOY_CONTEXT` e `MARCOU_AUTH_DEPLOY_PRIME_URL`, preservando a PR `#130`) e inclusão de `PKCE_VERIFIER_MISSING_MESSAGE` na allowlist de erros seguros de login.
- Guardrails canônicos de proteção de produção Supabase (`docs/AMBIENTES-SUPABASE.md`, `docs/AUDITORIA-PRODUCAO-RECONCILIACAO-2026-12-04.md` e alertas em `AGENTS.md`/`AGENT_TASK_MARCOU.md`, preservando a PR `#197`): fixa formalmente `peornypgltuueubmsucm` (`sa-east-1`) como projeto de produção, registra o drift real de histórico remoto observado em auditoria somente leitura e bloqueia qualquer suposição de projeto staging não confirmado.
- Agrupamento de atualizações compatíveis (`minor`/`patch`) e bloqueio automático de saltos `semver-major` em `.github/dependabot.yml`, evitando PRs de major incompatíveis com Node 22 LTS e `eslint-config-next`.

### Corrigido

- Sanitização de mensagens de erro de banco e paginação/limites em listagens de reservas (`src/server/{services,discovery,bookings}.ts`, `src/app/painel/{actions,booking-agenda,painel-client,page}.tsx` e `src/app/meus-agendamentos/page.tsx` — achados `MED-02` e `MED-05`): erros desconhecidos do PostgreSQL deixam de ser repassados crus à UI; mutações de agenda, expediente e exceções no `/painel` devolvem feedback acessível via `useActionState` sem engolir falhas silenciosamente; `listProviderBookingsForPanel` aplica teto explícito (`PANEL_BOOKINGS_LIMIT = 200` com indicador `hasMore`) e `/meus-agendamentos` recebe paginação (`CUSTOMER_BOOKINGS_PAGE_SIZE = 50`) e estado explícito de falha separado de lista vazia.
- Harness de concorrência de reservas verifica o contrato determinístico para a mesma chave de idempotência em contas distintas (Issue #202): exatamente uma reserva criada e a outra tentativa rejeitada com `slot_unavailable` (chamadas sobrepostas; a segunda perde a corrida de unicidade) **ou** `forbidden` (a primeira concluiu antes da consulta de replay, barrada por autorização antes de replay em `20261116035000_fix_booking_idempotency_authorization.sql`). O flake intermitente (24/1 em `booking-concurrency.mjs`) vinha de pressupor sempre `slot_unavailable`; forçar sobreposição exigiria alterar lógica de produção (sleep/barreira dentro do `create_booking`), vedado pela issue. Verificações de unicidade de reserva e de evento permanecem estritas; `npm run test:db` 100% verde (10 harnesses).
- `<html>` declara `data-scroll-behavior="smooth"`, eliminando o aviso de desenvolvimento do Next 16 sobre `scroll-behavior: smooth` e desativando a rolagem suave apenas durante transições de rota, como recomendado pelo framework.
- Testes e harnesses de banco deixam de depender do calendário real: `src/domain/bookings/availability.test.ts` congela o relógio (`vi.useFakeTimers` restrito a `Date`) e os harnesses `db-check`, `booking-concurrency` e `social-foundation-check` passam a derivar as datas das reservas da terça seguinte à execução (sempre ≥ amanhã). As datas fixas de 2026-12-01..29 eram futuras quando escritas e venceram em 04/12/2026, derrubando a suíte de disponibilidade e os três harnesses com `slot_in_the_past` (o que interrompia a cadeia `npm run test:db` antes dos harnesses seguintes). Com a correção, `test:db` fecha 100% verde (10 harnesses) e a suíte Vitest completa passa (69 arquivos / 589 testes).

### Adicionado

- Encerramento self-service de estabelecimento e exclusão definitiva de conta em conformidade com a LGPD (`supabase/migrations/20261205050000_lgpd_account_and_provider_deletion.sql`, `src/server/account-deletion.ts`, `src/app/minha-conta/{actions,privacy-danger-zone,page}.tsx` e `scripts/lgpd-deletion-check.mjs` — achado `ALTO-03`): evolução de FKs em `bookings`, `booking_services` e `service_category_suggestions` para `ON DELETE SET NULL` com `provider_name_snapshot` automático, RPCs server-only `prepare_provider_closure` e `prepare_account_deletion` (cancelando reservas futuras ativas com evento/notificação à contraparte, anonimizando PII do cliente em reservas históricas e coletando caminhos de `service-images` e `social-media` com tombstones `pending_delete`), deleção física dos objetos no Storage + `auth.admin.deleteUser` e zona de privacidade com confirmação explícita em `/minha-conta` e atalho em `/painel`.
- Criação real de publicações e rascunhos sociais, capa do estabelecimento, variantes otimizadas de mídia, modal acessível de serviços e vínculo completo de agendamento (`supabase/migrations/20261205020000_provider_cover_and_media_variants.sql`, `20261205040000_social_post_creation_and_feed_projection.sql`, preservando e unificando as PRs `#178`, `#199` e `#206` + correção `ALTO-04`): `create_social_post`, `get_my_social_provider`, `get_my_social_posts` e `set_social_post_status` (bloqueando publicar tipos visuais sem mídia `attached`), projeção de `serviceId`, `servicePriceCents`, `authorAvatarPath` e suporte ao tipo `"service"` no feed/detalhe/perfil, pré-seleção segura `?service=<id>` em `/p/[slug]`, rota `GET /social/media/[id]/[position]` com `resolve_social_post_media`, editor de mídia de rascunhos em `/social/novo/midia/[postId]`, `providers.cover_path` + `services.requires_image`, geração de variantes `optimized/` com `sharp`, reconciliação de órfãos/referências quebradas e diálogo `<dialog>` nativo de criação/edição de serviços no `/painel`.
- Camada de engajamento real do Marcou Social (Issue #93, local, sem aplicar em remoto): migration `20261204151000_social_engagement_reads.sql` — `get_public_social_feed` volta à assinatura de 3 argumentos com espectador via `auth.uid()` interno e projeta `likeCount`/`commentCount`/`providerId`; RPCs novas `get_public_social_post` (detalhe único, par bloqueado → null) e `get_public_social_author` (perfil publicado por slug com seus posts); `get_public_social_comments` passa a marcar `mine` (espectador identifica os próprios sem expor userId); RPCs `toggle_social_block_for_provider` e `set_social_mute_for_provider` resolvem o titular no banco — o cliente nunca envia uuid de conta. Servidor: `src/server/social-engagement.ts` (estado do espectador sob RLS: curtidas/salvos/follows) e `src/app/social/actions.ts` (ações fail-closed: flag + auth; identidade sempre do cookie; validação Zod; reconciliação pelo retorno das RPCs). UI: `LikeSaveBar` (curtir/salvar otimista com rollback), `FollowButton`, `CommentSection` (publicar/remover os próprios, contagem reconciliada) e `SafetyMenu` (bloquear/silenciar/denunciar) montadas em feed, detalhe e perfil apenas com backend + conta autenticada — modo demo permanece idêntico (curtida local declarada não persistida). Novos testes: `social-engagement.test.ts` (gate e mapeamento), `engagement-actions.dom.test.tsx` (otimismo/rollback/rótulos acessíveis/remoção própria) e seção de leituras no harness de engajamento (73 verificações).
- Controles de segurança do Marcou Social (Issue #103, local, sem aplicar em remoto): migration `20261204150000_social_safety_controls.sql` com `social_blocks`, `social_mutes` e `social_reports` (RLS só do titular, nenhuma política para `anon`, denúncia sem UPDATE/DELETE do autor para retenção/trilha), helper `social_accounts_blocked` como ponto único de enforcement e a extensão prevista na #92: `social_follow_allowed` rederivado com bloqueio simétrico e `get_public_social_feed` rederivada com espectador autenticado (`p_viewer` opcional — bloqueio em qualquer direção e mute do espectador filtram posts; anon continua vendo tudo e chamadas de 1 a 3 argumentos seguem válidas). RPCs idempotentes `toggle_social_block`, `set_social_mute`, `create_social_report` (motivos normalizados, descrição ≤ 1000, índice único parcial anti-tempestade, referência do alvo preservada após remoção para auditoria; `review`/`message` respondem `alvo indisponível` até existirem as tabelas de #102/#100) e `get_my_social_reports` (confirmação ao denunciante; identidade nunca sai por RPC, fila exclusiva de `service_role` para #105). Política explícita: reservas ativas entre bloqueados não são afetadas (motor fora do escopo). Novo harness `scripts/social-safety-check.mjs` (50 verificações) encadeado em `npm run test:db`; matriz de `privileges-check` e allowlists de `rls-isolation-check` atualizadas. Contrato, matriz de enforcement e rollback em `docs/SCHEMA-SEGURANCA-SOCIAL.md`. Nenhuma tabela existente alterada ou removida.
- Listas de conexões e estado de follow do Marcou Social (Issue #92, local, sem aplicar em remoto): migration `20261204130000_social_follow_lists.sql` — somente funções, nenhuma tabela criada ou alterada. RPC pública `get_public_provider_followers` com projeção mínima que nunca expõe o uuid da conta (cursor opaco md5; provider oculto → página vazia sem revelar existência), RPC privada `get_account_following` do próprio titular (`auth.uid()`, com flag `isPublished`), `get_social_follow_state` para botões em perfil/cards e `social_follow_allowed` como ponto único de decisão de follow — o bloqueio/suspensão (#103) estende essa função sem ciclos de dependência; `toggle_social_follow` rederivado com comportamento idêntico. Contadores derivados por `count(*)` (recontáveis por construção). Allowlists de `rls-isolation-check` atualizadas; harness de engajamento estendido com a seção de listas/estado. Privacidade e rollback em `docs/SCHEMA-ENGAJAMENTO-SOCIAL.md` §8.
- Release `v0.3.0` publicada por autorização do responsável após o merge da PR #195 (CI `quality` verde): notas em `docs/RELEASE-NOTES-2026-12-04-v0.3.0.md` e `package.json`/`package-lock.json` em `0.3.0`. A release entrega o schema de engajamento social (#90, migration não aplicada em remoto) e a correção da regressão de datas nos testes; nenhum deploy manual ou serviço externo foi alterado.
- Schema de engajamento do Marcou Social (Issue #90, local, sem aplicar em remoto): migration `20261204100000_social_engagement_schema.sql` com `social_follows`, `social_reactions`, `social_saves` e `social_comments` (RLS por `auth.uid()`, sem política para `anon`), contadores transacionais `like_count`/`comment_count` em `social_posts` mantidos por trigger, RPCs idempotentes `toggle_social_reaction`, `toggle_social_save`, `toggle_social_follow`, `add_social_comment`, `remove_social_comment`, RPC pública `get_public_social_comments` com projeção mínima (sem userId/telefone/estado interno; cursor inválido → primeira página; post indisponível → página vazia) e `recalculate_social_post_counters` exclusiva de `service_role`. Exclusão de comentário é lógica e auditável (`removed_by_user`/`removed_by_moderation`, sem revert pelo autor). Matriz de `privileges-check` e allowlists de `rls-isolation-check` atualizadas; novo harness `scripts/social-engagement-check.mjs` (52 verificações) encadeado em `npm run test:db`. Contrato e rollback em `docs/SCHEMA-ENGAJAMENTO-SOCIAL.md`. Nenhuma coluna existente alterada ou removida; feed demo e UI social permanecem inalterados.
- Polimento visual do feed social: contraste dos chips e da faixa de demonstração no tema escuro (borda sólida, texto primário), navegação e ações com alvo ≥ 44px, estado vazio de categoria com `aria-live`, aviso de perda de rascunho no compositor ao sair/recarregar (`isComposerDraftDirty`), e LCP do primeiro card via `next/image` `priority`.
- Camada de leitura real do Marcou Social atrás de flag (`MARCOU_SOCIAL_BACKEND_ENABLED`): com a flag desligada o comportamento demo/"em preparação" permanece idêntico; com a flag ligada tenta a RPC `get_public_social_feed` via Supabase e, em qualquer falha de config/rede/RPC, devolve `unavailable` sem vazar exceção. Gate em `src/lib/social/backend-gate.ts`; projeção mínima sem telefone, e-mail ou `storage_path`. UI sem mudança de contrato.
- Fundação de dados do Marcou Social (local, sem aplicar em remoto): migration `20261129120000_social_posts.sql` com tabelas `social_posts` e `social_post_media` (checks do contrato, trigger de forma da mídia, RLS por `providers.owner_id`, RPC pública `get_public_social_feed` security definer com projeção mínima e cursor inválido → topo, bucket privado `social-media`). Allowlist de `scripts/rls-isolation-check.mjs` e matriz de `scripts/privileges-check.mjs` atualizadas. Nenhuma tabela existente alterada; rollback é `drop` das duas tabelas e da função. Feed demo e UI social permanecem inalterados.
- Release `v0.2.0` publicada por autorização do responsável após o merge da PR #190 (`main` = `52db870`, CI `quality` verde): notas em `docs/RELEASE-NOTES-2026-11-29-v0.2.0.md` e `package.json`/`package-lock.json` em `0.2.0`. A release entrega a experiência social navegável em modo demonstração gated; nenhuma migration, deploy manual ou serviço externo foi alterado.
- Experiência navegável do Marcou Social (feed, perfil, detalhe e compositor) em `/social`, `/social/post/[id]`, `/social/p/[slug]` e `/social/novo`, com card reutilizável para os seis tipos de publicação do contrato, mídia vertical/quadrada/horizontal exibida sem corte (`object-fit: contain`), filtros *Para você*/*Recentes* e trilho de categorias com paginação por cursor estável, compartilhamento via Web Share com fallback de cópia e feedback acessível, estados de carregamento/erro/404/vazio/perfil sem posts e navegação mobile-first com atalho para o conteúdo. Sem backend: leitura de fixture **gated** e rotulada como demonstração, curtida local declarada como não persistida e compositor que explicita não enviar nada ao servidor. Conteúdo demo com oito profissões e oito imagens geradas, sem telefone, preço, marca d'água ou dado de cliente.
- Gate fail-closed da demonstração social (`MARCOU_DEMO_FEED_ENABLED`, mais `CONTEXT=deploy-preview` e `PULL_REQUEST=true`, com extensão local `MARCOU_DEMO_FEED_LOCAL`), rota `GET /social/demo-media/[file]` com validação de nome, `nosniff` e 404 com o gate fechado, `noindex` em todas as rotas sociais e leitura de fixture do disco em tempo de execução — verificado por varredura de `.next/static`/`.next/server`, sem ocorrência de identificadores `demo_*` nem do texto de demonstração. `next.config.ts` inclui o fixture no tracing das rotas sociais e libera o host do preview apenas no servidor de desenvolvimento.
- Documentação da entrega em `docs/SOCIAL-EXPERIENCIA.md` (diagnóstico, proposta de UX, telas e estados, matriz real × demonstração, acessibilidade, como rodar) e proposta de schema de publicações/mídia em `docs/PROPOSTA-SCHEMA-SOCIAL.md`, com DDL, RLS, Storage, moderação, rollback e as decisões pendentes do responsável — nenhuma migration criada ou aplicada.
- Testes da camada social: `src/lib/social/{feed,format,demo-gate,share,composer}.test.ts`, `src/server/social.test.ts`, `src/app/social/_components/interactions.dom.test.tsx` e `src/app/social/demo-media/[file]/route.test.ts` (51 testes) cobrindo cursor inválido, gate fechado, desfechos de compartilhamento, validação do compositor e isolamento da mídia demo.
- Hardening inicial de abertura pública (G1/G3/G4/G6): cabeçalhos HTTP com CSP Report-Only, error boundaries/404/loading, canonical e cards OG/Twitter para perfis, robots/sitemap/manifest/favicon com bloqueio de indexação em Deploy Previews, CODEOWNERS, SECURITY.md, templates GitHub e Dependabot. Sem CSP enforce ou mudanças em serviços externos.
- Handoff técnico em `docs/FECHAMENTO-AGENTES.md` para a revisão de endurecimento de abertura pública: escopo aprovado G1/G3/G4/G6, correções de preview/noindex e instrumentação da apresentação, e pendências G2/G5/G7/D9/D12. Registro de planejamento; não afirma implementação ou testes concluídos.
- Rate limiting server-side para abuso/força bruta (G2/D9): migration `20261129000000_rate_limit_buckets.sql` com `rate_limit_buckets` (RLS sem política, só `service_role`), RPC atômica `consume_rate_limit()` e `prune_rate_limit_buckets()`; `src/lib/rate-limit.ts` (políticas e extração de IP confiável) e `src/server/rate-limit.ts` (HMAC do sujeito, fail-open logado) aplicados a login, cadastro, reenvio de confirmação, recuperação de senha e criação de reserva. Nenhum IP/e-mail é persistido em claro; o cron interno (`GET /api/cron`) remove janelas antigas.
- Log estruturado e redigido (G11) em `src/server/log.ts` (uma linha JSON por evento, chaves sensíveis redigidas, erros apenas como `errorName`/`digest`) com eventos `rate_limit_blocked`, `rate_limit_unavailable`, `cron_reminders_failed`, `cron_job_failed` e `rate_limit_prune_failed`; `docs/OBSERVABILIDADE.md` com sinais, alertas recomendados, runbook e o que depende do responsável.
- Auditoria automatizada de RLS e isolamento entre tenants (G12): `scripts/rls-isolation-check.mjs` (81 verificações no PostgreSQL embutido, ligado a `npm run test:db`) cobre catálogo (RLS, `security_invoker`, policies, `EXECUTE` por papel, Storage) e fluxos cruzados entre dois tenants, prestador oculto, clientes e usuário alheio; `docs/SEGURANCA-ISOLAMENTO.md` registra contratos, achados e riscos residuais.
- Harness de rate limiting no banco (G2): `scripts/rate-limit-check.mjs` (30 verificações) prova incremento atômico sob concorrência, rotação de janela, `Retry-After`, poda idempotente e privilégios restritos a `service_role`.
- Testes de componente com DOM real (G10): `jsdom` + `src/components/theme-switcher.dom.test.tsx` (select acessível, troca de tema, cookie) e `src/app/reserva/[id]/whatsapp-action.dom.test.tsx` (link `wa.me` seguro e oculto para telefone inválido).
- Índice da documentação em `docs/README.md` (G18), agrupado por área, com convenções de handoff e pendências do responsável.
- `npm run migrations:report` (`scripts/migrations-report.mjs`): lista ordenada das migrations com prefixo de versão do Supabase e digest SHA-256 curto, para comparar com `supabase_migrations.schema_migrations` antes de aplicar. Somente leitura, sem rede.
- `docs/RUNBOOK-MIGRATIONS-STAGING.md`: roteiro para aplicar as migrations 26 e 27 em staging, com pré-condições, verificação pós-aplicação, smoke S1–S9, rollback e modelo de evidência.
- `docs/RELEASE-NOTES-2026-11-29.md`: notas da `v0.1.0`, publicada após o merge das PRs #181/#182 (tag e GitHub Release criados com autorização do responsável; nenhum deploy ou migration executados).
- `docs/HANDOFF-PROXIMO-AGENTE.md`: fila de pendências (staging, alertas, E2E, Lighthouse, borda, Storage, GitHub), o que cada uma exige de acesso/autorização, critérios de aceite e as armadilhas encontradas nesta rodada.

### Alterado

- Documentação dos posts sociais em `docs/MIDIA-SERVICOS.md` (#200): contrato de envio e limites (quantidade, alt, tamanho, dimensões, WebP sem metadados), o que a inspeção OCR garante e o que não garante, decisão pendente do bucket público `service-images` (OWNER_DECISION), resolução pública e fallback, estado não agendado do job de coleta de órfãos (PR #209 pendente), rollback operacional pela flag `MARCOU_SOCIAL_BACKEND_ENABLED` e evidências da auditoria de fechamento. Somente documentação; nenhuma alteração de código, migration, bucket ou configuração.

- Pisos de cobertura em `vitest.config.ts` sobem para o medido em 2026-12-04 (linhas 60.46, statements 57.9, funções 54.43, branches 47.32): novos pisos linhas 59, statements 56.5, funções 53, branches 46 — ~1,3–1,5 ponto de folga sobre o medido, sem reduzir nenhum piso anterior.

- Refinamento visual da camada social (`/social`) sem mudança de dados, rotas ou comportamento: cartões, trilho, skeletons e navegação usam as sombras dos tokens (`--ds-shadow-card`/`--ds-shadow-overlay`) e a elevação no hover é limitada a ambientes com ponteiro (`@media (hover: none)` desliga o deslocamento; `prefers-reduced-motion` desliga transição e zoom da mídia); mídia ganha zoom suave no hover e fundo de espera enquanto a imagem carrega; publicações só de texto (dica, novidade, serviço) exibem painel editorial com o glifo do tipo (`PostVisual`, decorativo, `aria-hidden`) em vez de área vazia; trilho de categorias com separador visual, hierarquia própria para categorias (borda suave) e "Limpar filtro" tracejado como saída; alvos de toque ≥ 44px mantidos no link de autor e nos links de categoria; selo do tipo com borda colorida e visível no mobile (antes oculto ≤ 600px); faixa de serviço com borda de marca à esquerda; ações com hierarquia (primária "Agendar", terciária "Conhecer o profissional") e feedback alinhado à linha de ações; estado vazio centralizado com borda tracejada; foco visível estendido a autor, marca, voltar, portfólio, opções de tipo e botões de link. Cobertura: 9 testes DOM novos (`filters`, `media`, `post-card`).

- Build e CI (G5/D13): `package-lock.json` passa a ser versionado; a CI instala com `npm ci --no-audit --no-fund` e `cache: npm`, mantendo `legacy-peer-deps=true` centralizado em `.npmrc`. `README.md` e `docs/PLATFORM.md` atualizados.
- Cobertura de testes (G9): `@vitest/coverage-v8` com `npm run test:coverage`, relatórios `text-summary`/`json-summary` e pisos em `vitest.config.ts` (linhas 58, statements 55, funções 52, branches 45) executados na CI.
- `GET /api/cron` agora também executa a poda de janelas de rate limiting e responde `jobs.rateLimitBuckets`, sem derrubar o job principal quando a poda falha.
- `docs/TESTE-REAL-PRODUCAO.md` passa a listar 27 migrations (incluindo as duas novas) na ordem de aplicação.
- `npm run audit` passa a exigir uma allowlist explícita e verificada para clientes `service_role` (cron e rate limiting), mantendo o gate de PKCE para todo o restante do código.

### Segurança

- Migration `20261129000100_harden_legal_rpc_grants.sql` (G12): revoga `EXECUTE` de `PUBLIC`/`anon` em `record_legal_acceptances()`, `has_current_legal_acceptances()` e `get_pending_legal_documents()`, mantendo `authenticated` e `service_role`.

### Adicionado

- Tema claro/escuro/automático (Issue #121): cookie `marcou-theme`, resolução de `prefers-color-scheme` antes da hidratação, seletor global acessível e cores de estados/telas migradas para tokens semânticos.
- ADR de pagamentos `docs/ADR-PAGAMENTOS.md` (Issue #28): separa a máquina de estados financeira do estado da reserva, recomenda Pix manual na Fase 1 e compara Asaas, Mercado Pago e Efí para futura Fase 2, com riscos, controles e decisões do responsável. Somente documentação; nenhuma integração ou transação foi ativada.
- ADR de segurança da demo do feed `docs/ADR-DEMO-FEED-LOCKS.md` (Issue #132): define gate duplo Deploy Preview + flag explícita, geração condicional para excluir fixtures do bundle de produção, isolamento sem Supabase/Auth e testes de não vazamento. Somente desenho; implementação segue bloqueada pelo feed funcional.
- Preparação pura da Fase 2 de E2E (sem novas dependências nem alterações de CI — Issue `#31`):
  - Módulo `src/lib/e2e-smoke.ts` e suíte `src/lib/e2e-smoke.test.ts` (11 testes Vitest) entregando trava fail-closed `assertSafeE2EEnvironment()` (bloqueia `peornypgltuueubmsucm` e `marcoou.netlify.app`, aponta probe `webServer` para `GET /api/health`), cálculo determinístico de data no fuso `America/Sao_Paulo` (`pickDeterministicE2EDate()`) e gerador de massa isolada RFC 2606 `.test` (`buildSmokeFixture()`) validado contra os schemas Zod reais e `aggregateBookingServices()`.
  - Seção 5 de `docs/ADR-E2E.md` com blueprint pronto de `supabase/config.toml` mínimo (Opção A), job `e2e` no CI e checklist em 4 passos para execução imediata pós-`OWNER_DECISION`.
  - Atualização de `docs/TESTE-REAL-PRODUCAO.md`, `docs/PLATFORM.md` e `README.md` para as 25 migrations na `main` (incluindo `20261128000800_email_queue_recipient_binding.sql` da PR `#170`, com compatibilidade validada nas ordens natural e `--include-all`).
- ADR de estratégia E2E e plano de Smoke E2E das 3 jornadas críticas em `docs/ADR-E2E.md` (Issue `#31`, Fase 1 do *Escopo refinado*): compara Supabase local via CLI/Docker no CI (recomendado para PRs sem custo nem segredos) contra projeto Supabase de *staging* dedicado (`OWNER_DECISION`), especifica as 3 jornadas contra build local (cadastro do prestador → criar serviço → publicar; reserva pública multi-serviço; confirmação/cancelamento pelo prestador e notificações) e registra medições reais atualizadas em `docs/QUALITY-AUDIT.md` (46 arquivos / 438 testes Vitest, 7 harnesses PostgreSQL com 24 migrations e `db-check` 140/140).
- Fundação neutra para futura entrega de e-mail transacional sem envio real (Issue `#26`):
  - ADR de escolha de provedor em `docs/ADR-EMAIL-PROVEDOR.md` comparando Resend, Postmark, Amazon SES e Brevo em entregabilidade (domínio próprio, SPF/DKIM/DMARC), custo, limites, tratamento de *bounce*/*complaint*, templates pt-BR e LGPD (aguarda `OWNER_DECISION`).
  - Interface `EmailSender` com implementação padrão `NoopEmailSender` (`src/server/email/sender.ts`, fail-closed, sem chamadas de rede e logs sem PII), renderizador pt-BR no fuso do prestador sem dados de terceiros com link exclusivo `/reserva/[id]` (`src/server/email/template.ts`) e processador de fila com backoff exponencial, estado terminal `dead` e reprocessamento seguro (`src/server/email/queue.ts`, 11 testes com mocks em `src/server/email/email.test.ts`).
  - Migration `supabase/migrations/20261128000700_email_delivery_queue.sql` criando tabela server-only `public.email_delivery_queue` (RLS sem acesso para `anon`/`authenticated`, validada em `scripts/privileges-check.mjs`, sem armazenar PII/corpo) e RPCs idempotentes `enqueue_email_delivery()` e `reprocess_dead_email_delivery()` (testadas em `scripts/db-check.mjs`). Nenhum envio real ou trigger foi ativado.
- Foto do perfil profissional na página pública e no painel, com preview local, upload/substituição/remoção autenticados, validação server-side JPEG/PNG/WebP e políticas Storage restritas ao dono (Issue #53). O harness PostgreSQL cobre o isolamento do prefixo de avatar; validação do serviço Supabase Storage real permanece pendente do responsável.
- Preferências de notificação por usuário, evento e canal (Issue `#13`):
  - Matriz `evento × destinatário × canal` documentada em `docs/NOTIFICACOES.md` (padrão: `in_app` ligado, `email` desligado por padrão até configuração de provedor em `#26`; `booking.cancelled` e `booking.changed` obrigatórios no aplicativo).
  - Nova migration `supabase/migrations/20261128000500_notification_preferences.sql` criando `public.notification_preferences` com RLS por `auth.uid()`, privilégios explícitos (validados em `scripts/privileges-check.mjs`), constraint impedindo silenciar eventos obrigatórios e função `public.is_notification_enabled()`.
  - Emissão em `notify_on_booking_event()` e `create_booking_reminders()` passa a respeitar as preferências preservando serialização `SKIP LOCKED` e idempotência diária por fuso do prestador (12 novos testes em PostgreSQL real em `scripts/db-check.mjs`).
  - Interface de gestão (`src/components/notification-preferences-form.tsx`, `src/domain/notifications/preferences.ts`, `src/server/notification-preferences.ts`, `saveNotificationPreferencesAction`) integrada em `/minha-conta` (cliente) e `/painel` (seção *Alertas* do prestador), com explicação dos eventos obrigatórios e sem ativar envio de e-mail.
- Contrato de tokens semânticos claro/escuro e catálogo inicial de componentes (Issue #27), com aliases para superfície, texto, borda, destaque, feedback, controles e foco. Tema escuro apenas preparado por atributo; seletor/persistência e cobertura visual permanecem na #121.
- Endpoint de saúde `GET /api/health` (`src/app/api/health/route.ts`, `src/server/health.ts`, Issue `#20`): modo mínimo responde HTTP `200` com `{ status, version, commit }` e `Cache-Control: private, no-store` sem consultar segredos nem expor configuração; modo profundo (`?deep=1`) exige `Authorization: Bearer <HEALTH_CHECK_SECRET>` comparado em tempo constante (`timingSafeEqual`, fail-closed) e verifica conectividade de banco via `@supabase/ssr` somente-leitura sem vazar detalhes internos.
- Política centralizada e testada de cabeçalhos HTTP de cache (`src/lib/cache-policy.ts`, `src/proxy.ts` e `next.config.ts`, Issue `#20`): páginas autenticadas, callbacks de autenticação e rotas `/api/*` recebem `Cache-Control: private, no-store, max-age=0, must-revalidate` (com defesa em profundidade em `next.config.ts`); rotas públicas anônimas recebem política explícita com `Vary: Cookie` e rebaixamento automático para `private, no-store` na presença de cookies de sessão ou `Set-Cookie`.
- Sistema tipográfico inicial (Issue `#27`): Manrope Variable para interface e Lora para títulos, fontes auto-hospedadas via Fontsource, tokens tipográficos, subconjuntos Latin/Latin Extended e licenças SIL OFL 1.1 em `LICENSES/`. Compactação incremental de espaçamentos na landing, autenticação e painel, mantendo alvos de toque de 44px. Nenhuma rota, regra de negócio ou migration alterada. Revisão visual final desktop/mobile continua pendente.

- Atalhos WhatsApp (`wa.me`) no detalhe da reserva e no painel do prestador, com normalização E.164 e RPC `booking_counterparty_phone` restrita a participantes (issue #57).
- Imagens opcionais para serviços no agendamento público, com bucket Storage público para leitura e escrita restrita ao dono, validação server-side de JPEG/PNG/WebP (5 MiB, 4096 px e 16 MP), substituição/remoção com limpeza best-effort e harness PostgreSQL para RLS de `storage.objects` (sem afirmar validação do serviço Supabase Storage real).
- Teste de integração PostgreSQL para `booking_counterparty_phone`: confirma o telefone somente para cliente e dono da reserva, nega terceiros e verifica grants mínimos da RPC.
- Roteiro operacional ordenado para teste real em produção pelo responsável em
  `docs/TESTE-REAL-PRODUCAO.md` (Issues `#30`, `#20`, `#26`, `#31`): sequência
  das 19 migrations (incluindo tratamento da ordem fora de sequência da PR
  `#142` e precedência obrigatória antes da `20261128000200` da PR `#145`),
  variáveis de ambiente por fase, teste de recuperação de senha pós-PR `#127`,
  reserva multi-serviço ponta a ponta pós-PRs `#142`/`#143`/`#146`, ativação
  segura e desligamento de cada scheduler (expiração, lembretes e Google
  Calendar) e plano de rollback por camada. Somente documentação; nenhuma
  migration ou scheduler foi aplicado/ativado.
- Cobertura de integração em PostgreSQL real (`scripts/db-check.mjs`) para
  expiração periódica (`expire_stale_bookings()`, `#128`), expiração inline e
  lembretes (`create_booking_reminders(24)`, `#38`) sobre reservas de múltiplos
  serviços (`20261125120000_booking_multiple_services.sql`, `#142`, e
  `20261128000200_booking_definer_search_path.sql`, `#145`): validação de
  snapshots agregados, preservação de `booking_services`, liberação completa da
  janela combinada (inclusive faixa do 2º serviço), idempotência diária por fuso
  do prestador na virada de dia UTC independente do fuso da sessão, concorrência
  (`FOR UPDATE SKIP LOCKED`) e verificação RLS/privilégios de `booking_services`.
- Página de confirmação `/reserva/[id]` com feedback visual por status, download `.ics` (duração e preço totais no evento) e rótulos compatíveis com reservas multi-serviço e de um serviço (PR `#68` / onda 2).
- Motor de reservas com múltiplos serviços do mesmo estabelecimento (Issue `#21`, PR `#139`): tabela `booking_services`, RPCs agregadas, seleção múltipla na página pública, compatibilidade com reservas de um serviço e migration `20261125120000_booking_multiple_services.sql`.
- Matriz de privilégios com grants mínimos para `notifications` e `booking_services` (`20261125130000_table_privileges_matrix.sql`).
- Consolidação documental “plataforma única, perfil público interno”:
  `docs/REVISAO-ARQUITETURA-SOCIAL.md` com auditoria, decisão de URL canônica
  `/p/[slug]` para o perfil público (alternativas `/{slug}`, `/@{slug}` e
  `/profissional/{slug}` rejeitadas/adiadas) e matriz de compatibilidade;
  ADR (`docs/DECISAO-ARQUITETURA-MARCOU-SOCIAL.md`), contrato de domínio,
  roadmap e prompt de agentes atualizados com os princípios de plataforma
  única, perfil como rota interna e visitante sem conta para conteúdo público.
  Nenhuma rota, migration ou configuração foi alterada.

- Documentação operacional consolidada em `docs/PLATFORM.md` (Issues `#30` e
  `#20`): inventário da stack na Netlify + Supabase, matriz verificada de
  variáveis de ambiente (`PUBLIC` vs `SERVER-ONLY / SECRET`), tabela de
  mecanismos canônicos únicos de schedulers (expiração, lembretes e Calendar),
  checklist pré-deploy, procedimento de rollback, backup/observabilidade e
  pendências de provisionamento do responsável.
- Cobertura unitária dedicada para `isCronAuthorized` em
  `src/server/cron-auth.test.ts` (fail-closed sem `CRON_SECRET`, header ausente,
  esquema inválido, comparação de comprimento/conteúdo em tempo constante e
  case-insensitivity de `Bearer`).
- Workflow de expiração automática exclusivamente (PR #128): GitHub Actions protegido por gate, Environment staging, validação de projeto Supabase, recusa explícita do project ref de produção, headers temporários e timeout/retry; reutiliza `expire_stale_bookings()` já existente e não cria RPC/migration de expiração.
- Pipeline CI passa a executar `npm run audit` junto às validações de PR.

- Rota cron de lembretes marcada como `server-only`, com guarda explícita para URL/chave ausentes e exceção do audit restrita ao arquivo e às garantias server-only.

- Scheduler de lembretes separado da expiração: endpoint protegido chama somente `create_booking_reminders(24)`; migration adiciona lock `FOR UPDATE SKIP LOCKED`, janela validada e harness cobre execução simultânea, cancelamento e expiração.

- `CHANGELOG.md` na raiz do repositório, `CONTRIBUTING.md` com o processo
  obrigatório de registro de mudanças e verificação automatizada
  (`scripts/changelog-check.mjs` / `npm run check:changelog`) integrada ao
  GitHub Actions (`.github/workflows/ci.yml`), exigindo que novas entradas da PR
  estejam dentro de `## [Unreleased]` sob subseção válida.
- Instrumentação de medição de fluxo completo no servidor estritamente livre de
  PII, senhas ou tokens (`measureAuthFlow`, `withAuthFlowCollector`,
  `withAuthTimingCollector`, `measureAuthStep` e emissão opt-in
  `AUTH_TIMING_LOG=1` em `src/server/identity.ts`), além de benchmark SQL local
  em PostgreSQL embutido (`scripts/identity-check.mjs`) para evidenciar a
  redução de consultas em `profiles`.
- Cobertura de testes unitários para `googleLoginAction`, `saveProfileAction`,
  `setPreferredModeAction` (troca entre Cliente e Profissional), bootstrap
  pós-login em `/inicio`, `ensureAuthProfile` (caminho rápido, primeiro login,
  backfill CAS e colisões concorrentes) e validador de changelog
  (`src/lib/changelog-check.test.ts`).
- Matriz canônica de requisitos de produto e sequência de dependências das
  Issues `#84`, `#91` e `#93` registrada em `docs/ROADMAP-MARCOU-SOCIAL.md`,
  preservando a arquitetura da Issue `#72`.
- Motor de reservas com múltiplos serviços (`booking_services`, RPCs de
  agregação, compatibilidade com reservas de serviço único e backfill) na
  migration `20261125120000_booking_multiple_services.sql` (PR `#123`).
- Matriz canônica de privilégios de tabelas/views em
  `scripts/privileges-check.mjs`, com handoff em
  `docs/handoffs/privilegios-tabelas.md` (PR `#123`).
- Integração unidirecional com Google Calendar (Issue `#29`, atrás de
  `GOOGLE_CALENDAR_ENABLED=false`): OAuth próprio com escopo
  `calendar.events`, tokens cifrados AES-256-GCM, outbox transacional
  alimentada por `booking_events`, worker protegido por bearer e página
  `/painel/integracoes/calendario`. O evento leva só serviço, início, fim e
  fuso. Migration `20261125153000_google_calendar_sync.sql` (não aplicada em
  ambiente remoto) e harness `scripts/calendar-check.mjs` em `npm run test:db`.
- Google Calendar (`#29`): ao conectar ou reconectar, reservas confirmadas
  futuras (até 500) e eventos de reservas canceladas durante uma suspensão são
  reenfileirados na mesma transação por trigger, sem gravar em
  `booking_events`; a outbox ganha `reason` (`booking_event` | `backfill`).

- Agenda do prestador (`src/app/painel/booking-agenda.tsx`) com filtros Próximos/Anteriores/Todos, busca por cliente, telefone ou serviço e agrupamento por dia local, apoiada pelas regras puras de `src/domain/agenda/agenda.ts` e coberta por `agenda.test.ts`.
- `listProviderBookingsForPanel` em `src/server/bookings.ts` retorna `{ bookings, failed }` para distinguir falha de consulta de agenda realmente vazia. Detalhes em `docs/AGENDA-PRESTADOR.md`.

### Alterado

- Roteiro operacional de produção `docs/TESTE-REAL-PRODUCAO.md` (junto com os
  inventários de `docs/PLATFORM.md` e `README.md`) atualizado para a `main` com
  24 migrations (`202611150001_initial_schema.sql` até
  `20261128000700_email_delivery_queue.sql`): inclui precedência do bucket
  `service-images` (`20261128000400` antes de `20261128000600`), verificação de
  `GET /api/health` (`?deep=1`) e política `Cache-Control`/`Vary` (`#20`),
  atalhos WhatsApp/DDD (`#57`), preferências de notificação no app e lembretes
  (`#13`), validação obrigatória de upload real no Supabase Storage para
  imagens de serviços e avatar (`#53`/`#57`), confirmação do canal de e-mail
  desligado por padrão (`#26`) e cuidados de rollback para Storage/banco.
- Hardening do pipeline CI (`.github/workflows/ci.yml`, substituindo a parte
  exclusiva da PR `#32`): adiciona `concurrency` (cancela runs redundantes fora
  da `main`), `timeout-minutes: 20`, steps nomeados e remove a execução
  duplicada de `npm run audit`, preservando todos os gates obrigatórios
  (`check:changelog`, `lint`, `typecheck`, `audit`, `test`, `test:db`, `build`).
- `.env.example` reorganizado com classificação explícita `PUBLIC` vs
  `SERVER-ONLY / SECRET` e lista comentada (sem valores) das variáveis
  server-side existentes na `main`, apontando para `docs/PLATFORM.md`.
- Documentação de schedulers alinhada em `docs/NOTIFICACOES.md`,
  `docs/BOOKING-OPS.md` e `README.md`: política explícita de retries para
  `GET /api/cron`, consolidação do mecanismo canônico único de expiração vs
  lembretes e referência à documentação de plataforma.
- Auditoria de segredos (`scripts/quality-audit.mjs`) passa a aceitar a forma `${{ secrets.NOME }}` do GitHub Actions como referência a placeholder, eliminando falso positivo em workflows legítimos; atribuições literais de valor e JWTs continuam sendo acusados.
- `npm run test:db` passa a executar também `scripts/booking-concurrency.mjs`, integrando à validação padrão os cenários concorrentes de criação e transição de agendamentos.
- Fluxo de login por senha (`loginAction`), cadastro imediato (`signupAction`),
  callback OAuth (`/auth/callback`) e confirmação de e-mail (`/auth/confirm`)
  unificados em `ensureAuthProfile`: logins recorrentes executam 1 único
  `SELECT display_name, phone` em `profiles` (zero escritas e zero segunda
  consulta para `phone`), reutilizando a mesma instância do cliente Supabase e
  o `user` já retornado por `exchangeCodeForSession`/`verifyOtp`.
- Carregamento pós-login paralelizado em `/inicio`, `/minha-conta` e `/painel`,
  eliminando ondas sequenciais desnecessárias entre `getOwnedProvider`,
  `countUnreadNotifications`, `profiles` e `getPreferredMode`.
- Documentação operacional em `docs/IDENTITY.md` atualizada com o diagnóstico
  verificado do erro `400 redirect_uri_mismatch` no Google OAuth, distinção
  entre callback do Supabase e callback final da aplicação, padrões de allowlist
  com query string e análise técnica da entregabilidade de e-mails.

- Painel do prestador (`/painel`) passa a renderizar a agenda por `BookingAgenda` dentro de `ProviderPanelMenu`, substituindo a tabela inline. A consulta permanece filtrada pelo prestador dono da sessão; falha de consulta aparece como aviso (`role="alert"`), e não como agenda vazia. A lista inclui contagem acessível, filtros com `aria-pressed`, agrupamento por dia e layout responsivo.

### Corrigido

- Normalização WhatsApp: DDDs 12–19 (e demais Anatel) deixam de ser rejeitados; internacional só com `+` explícito diferente de 55 (#153 regressão).
- Página pública (`#22`): reserva criada com sucesso voltava a mostrar "Não foi
  possível concluir a reserva" porque o `redirect()` do Next.js (que lança uma
  exceção de controle) estava dentro do `try/catch` de `bookSlotAction`. O
  redirect agora fica fora do bloco; teste cobre o caso (supera a PR `#40`).
- Padrões de `Redirect URLs` documentados em `docs/IDENTITY.md` corrigidos para
  contemplar query strings (`**`) no glob matcher do Supabase Auth e o formato
  real de Deploy Preview da Netlify (`--marcoou.netlify.app`).
- Tratamento explícito de falha na leitura inicial de `profiles` antes de
  decidir pelo provisionamento, evitando tentativa de escrita cega sobre estado
  desconhecido.
- Recuperação de senha (Issue `#70`): o proxy (`src/proxy.ts`) reencaminha um
  `code` ou `token_hash` que chegar fora do handler correto — ex.: landing page
  quando o Supabase substitui o `redirectTo` pelo Site URL — para
  `/auth/callback` ou `/auth/confirm` (`src/lib/auth-url.ts`), sem reaproveitar
  `next` da URL original e sem criar loops. O callback (`/auth/callback`)
  reconhece recuperação pelo `redirectType` do auth-js (além do legado
  `flow=recovery`) e encaminha a sessão PKCE válida para `/redefinir-senha`,
  avisando quando o verificador PKCE está ausente em outro navegador.
- Caracteres invisíveis na origem (Issue `#70`): `parseConfiguredOrigin` e
  `trustedAppOrigin` agora removem caracteres de formato Unicode (ex.: U+2060
  WORD JOINER, U+200B ZERO WIDTH SPACE, U+FEFF BOM) de `NEXT_PUBLIC_SITE_URL`
  antes de montar URLs de redirect. Isso evita que o Supabase rejeite o
  `redirectTo` por causa de um caractere invisível e faça fallback silencioso
  para a raiz do Site URL, enviando o usuário de volta à landing page.
- Segurança do fallback de recuperação: redirecionamentos do proxy agora usam
  origem validada (domínio oficial Marcou, previews numerados da Netlify ou
  localhost), não o Host recebido; testes cobrem Host malicioso e preservam
  previews e ambiente local.

### Segurança

- Hardening da fila de e-mail (#26): a RPC `enqueue_email_delivery` valida que o destinatário informado é o cliente ou o dono do prestador da reserva; os testes PostgreSQL verificam a matriz anon/authenticated/service_role das RPCs de e-mail, a matriz de funções cobre `is_notification_enabled` e as duas RPCs, e o processador não reivindica jobs quando o sender é `NoopEmailSender`. O ADR agora explicita que o worker/lease/backoff ainda é somente em memória e não constitui fila durável operacional.

- Endurece o `search_path` das cinco sobrecargas/helpers `SECURITY DEFINER` do motor de reservas multi-serviço para `pg_catalog, public`, com migration forward-only `20261128000200_booking_definer_search_path.sql` e regressões de `search_path` e grants mínimos em `social-foundation-check.mjs`.

- O harness `scripts/privileges-check.mjs` passa a integrar `npm run test:db`, validando a matriz completa de privilégios com defaults do Supabase emulados, incluindo as tabelas novas de reservas multi-serviço. Usa portas próprias (55438/55439) para não colidir com os demais PostgreSQL embutidos da suíte.

- Google Calendar (#29): callback OAuth falha fechado com `503` quando `NEXT_PUBLIC_SITE_URL` está ausente/inválida, sem aceitar a origem da própria requisição como fallback. Worker da outbox usa `lease_token` rotativo por claim e exige o token atual para confirmar/reagendar/encerrar jobs, impedindo ack tardio de worker cujo lease foi retomado. Migration `20261128000000_calendar_worker_fencing.sql`; harness `calendar-check.mjs` passa a integrar `npm run test:db`. Revogação externa do refresh token permanece pendente no banco até confirmação do Google; falhas transitórias são repetidas pelo worker, com `complete_calendar_disconnect` removendo a conexão só após sucesso. Funções Calendar recebem `search_path = pg_catalog, public` na migration `20261128000100_calendar_disconnect_revocation_retry.sql`.

- Hardening dos privilégios de tabela herdados do Supabase (Issue `#125`):
  migration `20261125140000_harden_public_table_privileges.sql` remove
  `TRUNCATE`/`REFERENCES`/`TRIGGER` de `anon`/`authenticated` nas 8 tabelas
  legadas, deixa escrita direta só onde há política (`profiles`/`providers`
  perdem `DELETE`; `bookings`/`booking_events` ficam só leitura) e tira o
  `SELECT` inútil de `anon` em reservas e eventos. `scripts/privileges-check.mjs`
  passa a emular os defaults do Supabase desde a primeira migration, aplica
  regras globais (RLS, T/R/G, escrita × política) e roda fluxos reais.
- Proteção contra condições de corrida no provisionamento de `profiles`:
  inserção inicial com `ON CONFLICT (id) DO NOTHING` (`ignoreDuplicates: true`)
  e backfill de `display_name` condicionado por guarda CAS (`IS NULL` / valor
  anterior), impedindo que requisições paralelas sobrescrevam nome ou telefone
  já escolhidos pelo usuário em `/perfil`.
- Migration aditiva `20261125130000_table_privileges_matrix.sql` (PR `#123`):
  remove o `UPDATE` direto de `authenticated` em `notifications` (a aplicação
  usa apenas as RPCs de leitura) e reafirma os grants mínimos de
  `booking_services`, sem alterar `bookings`, `booking_events`, dados, RLS ou
  assinaturas.
- `npm run test:db` falha se uma tabela ou view nova em `public` surgir sem
  entrada na matriz de privilégios; as três tabelas do Calendar entram na
  matriz só com `service_role` e são verificadas na fase `after`.
- Google Calendar (`#29`): state OAuth consumido de forma atômica
  (`consume_calendar_oauth_state`) antes da troca do code e preso ao usuário que
  iniciou o fluxo; escopo `calendar.events` exigido em `tokens.scope`;
  `/api/calendar/connect` passa a aceitar só POST com checagem de origem; claim
  processa no máximo um job por reserva, em ordem; falhas de persistência
  deixam de ser ignoradas; estado terminal `dead`; `invalid_grant` suspende a
  conexão; desconexão mantém tokens e vínculos até os eventos saírem do Google
  (ou serem marcados como órfãos).
- Google Calendar (`#29`): cliente service-role do servidor criado via
  `@supabase/ssr` (sem cookies) e rotas/página do Calendar com guarda de
  configuração do Supabase; `npm run audit` volta a 0 falhas e 0 avisos.
