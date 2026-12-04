# Auditoria de RLS e isolamento entre clientes/tenants (G12)

> **Resultado desta rodada:** 81 verificações automatizadas no PostgreSQL real,
> todas aprovadas, incluindo 51 tentativas de acesso cruzado entre dois tenants,
> um prestador oculto, dois clientes e um usuário alheio. Uma falha real foi
> encontrada e corrigida (ver §4.1). Riscos residuais estão em §5.

## 1. Por que um harness dedicado

Os testes existentes cobriam bem o **motor de reservas** (`scripts/db-check.mjs`,
que já exercita isolamento de reservas) e a **matriz de privilégios**
(`scripts/privileges-check.mjs`, que prova RLS ativa e privilégios por papel).
Faltava cobrir o restante do schema com o mesmo rigor:

- leitura/escrita cruzada em `services`, `availability_*`, `provider_service_areas`,
  `service_category_suggestions`, `notification_preferences`,
  `account_preferences` e `legal_acceptances`;
- `booking_services`/`booking_events` por participação;
- RPCs `booking_counterparty_phone`, `mark_notification_read`,
  `set_preferred_mode`, `transition_booking`, `create_booking` por ator;
- Storage (bucket público de imagens, escrita restrita ao dono);
- **contratos estruturais** que impedem regressão silenciosa quando o schema
  evolui (policy nova permissiva, view sem `security_invoker`, função nova
  executável por `anon`, tabela interna que ganhe política).

`scripts/rls-isolation-check.mjs` (ligado a `npm run test:db`) faz isso em um
cluster PostgreSQL embutido, com as **27 migrations** aplicadas na ordem natural
e os default privileges do Supabase emulados antes da primeira migration.

## 2. Contratos declarados no harness

O harness falha se o schema sair destes contratos — cada item exige revisão
explícita para mudar:

| Contrato | Regra |
| --- | --- |
| RLS | Toda tabela base de `public` tem `relrowsecurity = true`. |
| Views | Toda view de `public` declara `security_invoker = true` (não herda o dono). |
| Escrita | Nenhuma policy de `INSERT`/`UPDATE`/`DELETE`/`ALL` vale para `public`/`anon`. |
| `WITH CHECK` | Toda policy de `INSERT`/`UPDATE`/`ALL` declara `WITH CHECK`. |
| Ator | Toda policy de escrita deriva o ator de `auth.uid()` (nunca de id vindo do cliente). |
| Leitura anônima | Somente `providers`, `services`, `availability_rules`, `availability_exceptions`, `legal_documents`, `service_categories`, `service_category_versions`, `service_category_aliases`. |
| `USING (true)` | Somente `legal_documents` (metadados públicos por desenho; não há texto canônico nem PII na tabela). |
| Tabelas internas | `app_runtime_config`, `feature_flags`, `feature_flag_overrides`, `calendar_connections`, `calendar_sync_outbox`, `booking_calendar_events`, `email_delivery_queue`, `rate_limit_buckets` **não têm policy alguma** (nega tudo por padrão). |
| `SECURITY DEFINER` | Toda função fixa `search_path`. |
| `EXECUTE` | `anon` só executa `get_provider_schedule`, `get_public_provider_discovery` e `is_public_feature_enabled`; `authenticated` só executa as RPCs da própria conta (lista em `AUTHENTICATED_EXECUTE_ALLOWLIST`). |
| Storage | Nenhuma escrita para `anon`; toda escrita de `authenticated` valida o dono via `auth.uid()` e o caminho `providers/<provider>/…`. |

## 3. Fluxos exercitados (resumo)

- **anon:** não lê reservas, perfis, notificações, `booking_services`,
  preferências, áreas de atendimento nem aceites; não vê prestador oculto ou
  serviço inativo; lê os dois prestadores publicados; não cria reserva.
- **Tenant A contra tenant B:** não atualiza/apaga/cria serviços, regras de
  disponibilidade, prestador, área de atendimento, sugestão de categoria,
  preferência de notificação, notificação nem aceite de B; não lê dados privados
  de B; **lê** o catálogo público de B (necessário para a página de reserva) e
  nada além disso.
- **Reservas:** cliente A não lê reserva de B; prestador A não lê reserva de B;
  usuário alheio não lê nenhuma; participantes leem as suas; `booking_services`
  e `booking_events` seguem a participação.
- **RPCs:** `mark_notification_read` de terceiro falha com
  `notification_not_found` e não altera a notificação; `transition_booking`
  cruzado retorna `forbidden`; `create_booking` como `anon` é negado;
  `set_preferred_mode` altera só o próprio usuário; `get_preferred_mode` de
  cliente sem prestador retorna `customer`.
- **G13 (WhatsApp):** `booking_counterparty_phone` retorna `null` para terceiro,
  telefone do prestador para o cliente e telefone do cliente para o prestador —
  o link `wa.me` só é montado quando o telefone é válido (coberto também em
  `src/app/reserva/[id]/whatsapp-action.dom.test.tsx`).
- **Storage:** anon lê o bucket público; anon não escreve; dono grava no próprio
  caminho; A não grava avatar nem imagem de serviço no caminho de B; caminho com
  `..` é rejeitado.
- **service_role:** continua lendo reservas, notificações e contadores (operação).

## 4. Achados

### 4.1 Corrigido — `anon` executava RPCs legais

`record_legal_acceptances(jsonb)`, `has_current_legal_acceptances()` e
`get_pending_legal_documents()` herdavam `EXECUTE` de `PUBLIC` (default privileges
do Supabase) e respondiam a `anon`. As três dependem de `auth.uid()` e só são
chamadas por `/consentimento`, que exige sessão.

Correção: migration aditiva
`supabase/migrations/20261129000100_harden_legal_rpc_grants.sql`
(`revoke … from public, anon` + `grant … to authenticated, service_role`).
O harness falha se `anon` voltar a executá-las.

### 4.2 Documentado, não alterado — bucket público de imagens

O bucket `service-images` é **público por desenho** (imagens aparecem em páginas
públicas). Consequência: quem tiver a URL exata de uma imagem de um prestador
não publicado ainda consegue baixá-la. Mitigações atuais: caminho contém UUIDs
(não enumeráveis), sem listagem pública documentada, imagens não entram em
sitemap/busca. Para eliminar o risco seria preciso bucket privado + URLs
assinadas + ajuste de cache/`next/image` — mudança maior, com impacto de
produto, que deve ser decidida pelo responsável.

### 4.3 Aceito — funções internas executáveis por `service_role`

`enqueue_calendar_*`, `notify_on_booking_event`, `notification_payloads`,
`validate_service_discovery_configuration`, `protect_last_customer_service_area`
e `reprocess_dead_email_delivery` são `SECURITY DEFINER` e não são executáveis
por `anon`/`authenticated`, mas continuam disponíveis para `service_role`.
Isso é operacionalmente necessário (cron/worker) e não amplia a superfície
pública; fica registrado como decisão consciente.

### 4.4 Observação — `providers` oculto ainda visível ao dono

A policy `providers_read_published_or_owned` é `USING (is_published OR owner_id =
auth.uid())` para o papel `public`, ou seja, `anon` também avalia a expressão.
Sem sessão, `auth.uid()` é `null`, então o prestador oculto não aparece — o
harness confirma isso em fluxo real. Mantido como está (a expressão é correta e
legível).

## 5. Riscos residuais e próximos passos

1. **Storage privado + URLs assinadas** (§4.2) — decisão de produto.
2. **Superfície de `service_role`**: manter a regra de nunca expor essa chave no
   cliente (já verificada por `npm run audit`) e restringir novas RPCs
   internas quando não houver uso real.
3. **RLS em novas tabelas**: toda tabela nova precisa entrar em
   `scripts/privileges-check.mjs` (matriz) **e** passar pelo harness de
   isolamento; tabela sem policy para cliente é o padrão para dados internos.
4. **Validação no Supabase real**: o harness emula default privileges e o schema
   de `storage`, mas não o serviço Storage/PostgREST real. A validação em
   staging continua pendente do responsável (ver `docs/TESTE-REAL-PRODUCAO.md`).
5. **Sessão/JWT**: os fluxos usam `request.jwt.claim.sub` como `auth.uid()`,
   equivalente ao que o PostgREST injeta; a substituição de JWT real é feita pelo
   Supabase e não é reproduzida aqui.

## 6. Como executar

```bash
# apenas o harness de isolamento (≈5 s, PostgreSQL embutido)
node scripts/rls-isolation-check.mjs

# suíte completa de banco (inclui privilégios, concorrência, Calendar, rate limit)
npm run test:db
```

Para adicionar uma tabela ao schema:

1. Decida o padrão: **interna** (sem policy, só `service_role`) ou **por ator**
   (policy com `auth.uid()`), ou **pública** (entre na allowlist com
   justificativa).
2. Atualize `scripts/privileges-check.mjs` (matriz de privilégios).
3. Se for pública, atualize `PUBLIC_READ_TABLES` em
   `scripts/rls-isolation-check.mjs` e documente aqui.
4. Adicione o fluxo cruzado no harness — o padrão é: A não alcança B.

## 7. Posts: aplicação do OWNER_DECISION (§5.1) — #200 / parte de #84

**Nenhuma decisão do proprietário por private + signed URLs foi recebida.**
Default adotado: reaproveitar **`service-images` público**, com paths
`providers/{provider_uuid}/posts/{post_uuid}/{random_uuid}.webp`. Não se muda
publicidade, listagem ou permissões dos demais prefixos. `OWNER_DECISION` por
bucket privado e URLs assinadas server-side continua **pendente**; esta entrega
não converte o bucket nem trata uma URL pública como autorização.

Consequências iguais às de §4.2: conhecer a URL permite baixar uma imagem de
rascunho **já inspecionada**, ou de post arquivado, até remoção/cache expirar.
O resolver do feed só redireciona para referência inspecionada de post/provider
publicados, mas não revoga um URL previamente divulgado. Antes da primeira
publicação no Storage, OCR/decode obrigatórios retêm conteúdo detectado e falhas
sem upload. O legado no bucket privado `social-media` permanece privado e não é
promovido silenciosamente. Uma futura decisão private exige nova migration e
resolver emitindo URL assinada server-side, com revisão de TTL/cache/`next/image`.

A migration `20261204143000_social_media_pipeline.sql` reduz grants de
`social_post_media` para SELECT do dono; revoga as três policies de escrita
legadas de `social-media`; mantém `social_media_objects` interno, com RLS e
nenhuma policy para cliente. Todas as seis novas funções SECURITY DEFINER fixam
`search_path = pg_catalog, public`, revogam EXECUTE de PUBLIC/anon/authenticated
na mesma migration e só as RPCs necessárias recebem grant para `service_role`.
Trigger de fence não tem EXECUTE concedido aos clientes.

`scripts/social-media-check.mjs` cobre bypass por grants/RLS, ator forjado,
tenant cruzado, leases, GC com janela de segurança, tentativa de ressuscitar
objeto e corrida GC/anexação. Não foram ampliadas allowlists públicas: só a lista
de tabelas **internas** passou a incluir o ledger, com justificativa acima.
Contrato completo, logging sem PII, riscos de OCR textual (não moderação visual),
operação e rollback: `MIDIA-SERVICOS.md` — seção Posts.
