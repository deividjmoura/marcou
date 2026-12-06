# Plano de reconciliação e ativação — Supabase PRODUÇÃO — 2026-12-05

> **Decisão vigente do responsável (05/12/2026): não haverá ambiente de staging separado.**
> Este plano substitui, para esta operação, qualquer orientação histórica que exija criar/usar staging.
> O único destino é o projeto oficial `peornypgltuueubmsucm`, tratado como PRODUÇÃO.
>
> **Estado desta entrega: PREPARAÇÃO / NO-GO.** Nenhum comando Supabase remoto foi executado por este trabalho; nenhum dado, schema, migration history, bucket ou configuração foi alterado.

## 1. Identidade e evidências

- Repositório: `deividjmoura/marcou`
- `main` confirmado em `1fb285af44ba46eb1483e1d72ed4029118ec399b` (merge da PR #207).
- Projeto de destino: `peornypgltuueubmsucm` (região `sa-east-1`).
- Pré-verificação SQL: [PRODUCAO-PRECHECK-RECONCILIACAO-2026-12-05.sql](./PRODUCAO-PRECHECK-RECONCILIACAO-2026-12-05.sql).
- Auditoria-base: `docs/AUDITORIA-PRODUCAO-RECONCILIACAO-2026-12-04.md`.
- Inventário consolidado: `docs/handoffs/2026-12-05-consolidacao-auditoria.md`.

A auditoria anterior observou cinco registros remotos:
`20261116030603`, `20261116030622`, `20261116030626`,
`20261116030651` e `20261117150310`.
Os quatro primeiros/últimos registros não devem ser considerados equivalentes às versões locais apenas por nome ou tema. A entrada `20261116030651` é especialmente importante: o SQL histórico não é igual à migration #8 atual.

## 2. Pré-verificação — executar e devolver os resultados

1. Abra o SQL Editor do projeto `peornypgltuueubmsucm` no Dashboard e confirme visualmente o nome/ref do projeto.
2. Execute integralmente o arquivo SQL de pré-verificação.
3. Exporte/cole os resultados das seções 0–14, em especial:
   - colunas e registros completos de `supabase_migrations.schema_migrations`;
   - presença das versões locais 01–25;
   - tabelas, colunas, constraints, índices, funções, triggers e policies;
   - grants efetivos;
   - bucket `service-images`;
   - definições de todas as funções `SECURITY DEFINER`.
4. Não execute nenhum SQL adicional de escrita. A pré-verificação contém apenas `SELECT`.

**Gate P0:** se o projeto identificado não for exatamente `peornypgltuueubmsucm`, interromper. Se houver erro em qualquer consulta, preservar o erro e não inferir ausência de objetos.

## 3. Reconciliação do histórico — não executar até revisão dos resultados

### 3.1 Recuperar o SQL histórico exato

A entrada `20261116030651` não possui arquivo correspondente na árvore atual e seu SQL difere da migration #8. Antes de alterar o histórico, é necessário recuperar os statements exatos armazenados pelo Supabase e compará-los com o inventário do repositório.

Com autorização específica para a consulta remota, usar a versão instalada da CLI e conferir primeiro `supabase migration fetch --help`. A recuperação deve ser tratada como leitura remota; o arquivo recuperado será revisado e versionado localmente com a versão histórica original `20261116030651`, sem reescrever o conteúdo. **Não substituir esse registro pela migration #8.**

### 3.2 Normalizar somente os quatro registros equivalentes

Somente se o SQL histórico e o schema provarem equivalência integral:

- remoto `20261116030603` ↔ local `202611150001` (migration 01);
- remoto `20261116030622` ↔ local `202611150002` (migration 02);
- remoto `20261116030626` ↔ local `202611150003` (migration 03);
- remoto `20261117150310` ↔ local `202611160001` (migration 04).

A operação `migration repair` altera somente o histórico, não executa SQL de schema. O padrão de comandos, **ainda não autorizado para execução**, é:

```bash
supabase migration repair \
  20261116030603 20261116030622 20261116030626 20261117150310 \
  --status reverted --remote=peornypgltuueubmsucm

supabase migration repair \
  202611150001 202611150002 202611150003 202611160001 \
  --status applied --remote=peornypgltuueubmsucm
```

Não adicionar `--yes`: a confirmação interativa deve permanecer ativa. Não executar nenhum dos comandos acima antes da aprovação específica do responsável e da prova de equivalência. Se qualquer uma das quatro comparações falhar, interromper e elaborar um reparo individual; não marcar a versão como aplicada.

### 3.3 Preservar a entrada legada

A versão `20261116030651` deve permanecer registrada. A ação correta é recuperar e incluir seu SQL histórico exato como migration local com a mesma versão, se a recuperação comprovar que o arquivo ausente é de fato o conteúdo aplicado. Não apagar nem marcar essa versão como reverted para “limpar” a lista.

### 3.4 Confirmar alinhamento antes de aplicar schema

Depois de eventual reconciliação aprovada:

```bash
supabase migration list --remote=peornypgltuueubmsucm
```

O resultado deve mostrar correspondência inequívoca para as versões históricas. Em seguida, revisar o dry-run:

```bash
supabase db push --dry-run --remote=peornypgltuueubmsucm
```

Se o dry-run listar uma migration já aplicada, omitir uma migration pendente ou apontar versão local anterior à última remota, **parar**. Não usar `--include-all` como tentativa de contornar ordem sem revisar as dependências e os timestamps.

## 4. Aplicação das migrations pendentes

A auditoria de 04/12 concluiu que a migration 05 não está aplicada e que as migrations 06–29 também não constavam do histórico. O handoff de 05/12 confirma que as migrations 33–37 foram entregues localmente, mas não aplicadas ao remoto. Portanto, não é seguro saltar diretamente para 26–37: as dependências 05–25 precisam ser comprovadas/aplicadas primeiro.

Ordem canônica do repositório:

| # | Versão | Arquivo | Área |
|---:|---|---|---|
| 05 | `20261116035000` | `fix_booking_idempotency_authorization` | Autorização/idempotência de reservas — prioridade de segurança |
| 06 | `202611230001` | `legal_documents_and_acceptances` | Documentos e aceite LGPD |
| 07 | `20261123130000` | `social_rollout_foundation` | Configuração e flags |
| 08 | `20261123133000` | `harden_security_definer_grants` | Privilégios de funções |
| 09 | `20261123140000` | `account_modes` | Preferências de conta |
| 10 | `20261123143000` | `discovery_taxonomy_service_areas` | Taxonomia e áreas |
| 11 | `20261125120000` | `booking_multiple_services` | Serviços múltiplos |
| 12 | `20261125130000` | `table_privileges_matrix` | Matriz de privilégios |
| 13 | `20261125140000` | `harden_public_table_privileges` | Hardening de tabelas públicas |
| 14 | `20261125153000` | `google_calendar_sync` | Integração de agenda |
| 15 | `20261127000000` | `booking_transition_concurrency_lock` | Concorrência de reservas |
| 16 | `20261127000100` | `reminder_concurrency_lock` | Concorrência de lembretes |
| 17 | `20261128000000` | `calendar_worker_fencing` | Fencing do worker |
| 18 | `20261128000100` | `calendar_disconnect_revocation_retry` | Revogação/retry |
| 19 | `20261128000200` | `booking_definer_search_path` | Search path seguro |
| 20 | `20261128000300` | `booking_counterparty_phone` | RPC de telefone da contraparte |
| 21 | `20261128000400` | `service_images_storage` | Bucket/policies de imagens |
| 22 | `20261128000500` | `notification_preferences` | Preferências de notificação |
| 23 | `20261128000600` | `provider_avatar_storage` | Caminho/avatar do prestador |
| 24 | `20261128000700` | `email_delivery_queue` | Fila server-only de e-mail |
| 25 | `20261128000800` | `email_queue_recipient_binding` | Vínculo do destinatário |
| 26 | `20261129000000` | `rate_limit_buckets` | Contadores e RPCs de rate limit |
| 27 | `20261129000100` | `harden_legal_rpc_grants` | Grants das RPCs legais |
| 28 | `20261129120000` | `social_posts` | Posts sociais |
| 29 | `20261204100000` | `social_engagement_schema` | Engajamento |
| 30 | `20261204130000` | `social_follow_lists` | Listas de follows |
| 31 | `20261204150000` | `social_safety_controls` | Segurança social |
| 32 | `20261204151000` | `social_engagement_reads` | Leituras/feeds |
| 33 | `20261205010000` | `social_block_enforcement` | Bloqueio bidirecional/RLS |
| 34 | `20261205020000` | `provider_cover_and_media_variants` | Capa e variantes |
| 35 | `20261205030000` | `social_media_pipeline` | Ledger, leases e GC de mídia |
| 36 | `20261205040000` | `social_post_creation_and_feed_projection` | Criação/projeção de posts |
| 37 | `20261205050000` | `lgpd_account_and_provider_deletion` | Encerramento LGPD |

Aplicar apenas migrations que o inventário e a comparação de schema provarem ausentes. Se uma migration estiver ausente do histórico, mas todos os seus efeitos já existirem, comparar definições, grants, policies e dados antes de decidir entre executar ou reparar apenas o histórico. Não inferir equivalência por `IF NOT EXISTS`, nome de tabela ou presença parcial.

### 4.1 Gatilhos de parada específicos

- **Migration 05:** o audit anterior encontrou replay de `create_booking` sem validação de evento/propriedade. Confirmar a definição atual da função e executar os testes de isolamento/autorização antes de liberar tráfego social/reservas.
- **Migrations 12–13:** conferir grants antes/depois. Não compensar erro com grants amplos a `anon`, `authenticated` ou `PUBLIC`.
- **Migration 21/23:** o bucket esperado é `service-images`; avatar reutiliza esse bucket. Conferir policies existentes para evitar duplicação ou policy permissiva conflitante.
- **Migration 26:** rate limit usa tabela sem policies para clientes e RPCs server-only. A falha de configuração no app está documentada como fail-open; não considerar a proteção ativa antes de validar a RPC.
- **Migration 35:** `claim_social_media_orphans` só pode reivindicar objetos antigos sem referência; a deleção física é feita pela Storage API após a claim no ledger. Não executar deleção manual de objetos.
- **Migration 37:** antes de alterar FKs, verificar duplicidades em `booking_services(booking_id, service_id)`, referências compostas órfãs e integridade de `service_category_suggestions.submitted_by`. A migration atual altera nulabilidade/FKs e faz backfill de `provider_name_snapshot`; não executar sem validar os dados existentes.

## 5. Política de disponibilidade e locks

Não é tecnicamente honesto prometer “zero downtime” para um lote de 33 migrations sem observar volume, tamanho de tabelas e locks do banco. A maior parte das mudanças é aditiva, mas `ALTER TABLE`, criação/validação de FKs, índices e o backfill da migration 37 podem bloquear escritas por períodos curtos.

Para reduzir risco:
- obter e conferir backup/PITR disponível antes de qualquer escrita;
- executar em janela de baixo tráfego com observabilidade aberta;
- aplicar em lotes pequenos, validar cada lote e interromper no primeiro erro;
- definir `lock_timeout`/timeouts operacionais compatíveis com a ferramenta de aplicação, sem ignorar erro de lock;
- não usar `CREATE INDEX CONCURRENTLY` dentro de migrations transacionais sem adaptar e testar o procedimento;
- monitorar locks, consultas longas, erros 5xx, filas de reservas e logs da aplicação;
- não fazer rollback destrutivo automático. Cada rollback precisa ser específico e considerar dados já escritos.

Se o requisito for indisponibilidade absolutamente zero, as migrations que exigem locks/backfill precisam ser redesenhadas em fases expand/contract antes da execução.

## 6. Critérios de GO após aplicação

- Histórico remoto e arquivos locais alinhados, incluindo o legado 20261116030651.
- Todas as migrations 05–37 aplicadas ou comprovadamente reconciliadas individualmente.
- Nenhuma divergência estrutural não explicada em tabelas, colunas, constraints, índices, funções, grants, RLS, policies, triggers e Storage.
- Definição de `create_booking` com autorização de replay correta.
- RPCs de rate limit e legais com ACLs estritas.
- Buckets e policies de mídia correspondentes às migrations.
- Testes locais obrigatórios verdes: lint, typecheck, audit, test:coverage, test:db e build.
- Smoke tests funcionais de produção autorizados e controlados, sem expor credenciais ou dados pessoais.
- `MARCOU_SOCIAL_BACKEND_ENABLED` só poderá ser habilitada depois da validação de migrations, secrets e pipeline de mídia.

## 7. Autorização

Este documento prepara o plano, mas **não autoriza** execução remota. Antes de qualquer consulta remota adicional (inclusive fetch/list remoto) ou escrita (repair, db push, SQL DDL/DML), apresentar ao responsável:
1. resultados do pré-check;
2. lista exata de versões que serão reparadas;
3. lista exata de migrations que serão aplicadas;
4. backup/PITR e janela;
5. comandos exatos e efeitos esperados.

A autorização deve ser explícita para a operação e para o projeto `peornypgltuueubmsucm`. Sem isso, permanecer em NO-GO.
