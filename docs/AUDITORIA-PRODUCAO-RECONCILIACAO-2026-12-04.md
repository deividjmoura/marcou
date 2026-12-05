# Auditoria de reconciliação — Supabase PRODUÇÃO — 2026-12-04

## Parecer executivo

**NO-GO para aplicar migrations 26–29 em PRODUÇÃO.** A auditoria foi somente de leitura. Foram consultados o histórico de migrations e metadados/schema do banco de PRODUÇÃO. Nenhuma migration foi aplicada, nenhum registro foi alterado, nenhuma tabela/policy/bucket foi removida ou criada e nenhuma configuração foi modificada.

Projeto consultado: `Marcou` — ref `peornypgltuueubmsucm`, região `sa-east-1`, status observado `ACTIVE_HEALTHY`. **Classificação operacional corrigida em 04/12/2026: provavelmente PRODUÇÃO, conforme informado pelo responsável; tratar como produção por segurança.** A tarefa anterior classificou incorretamente essa ref como STAGING; a classificação desta auditoria foi corrigida.

Commit de referência: `2023786e3cf21f6b275a123a018abf0ce0fed1ee` (HEAD de `main` durante a coleta). Coleta: 2026-12-04, aproximadamente 01:10 BRT.

## 1. Histórico remoto observado

`supabase migration list` via integração e leitura de `supabase_migrations.schema_migrations` retornaram exatamente cinco linhas:

| Versão remota | Nome remoto | SQL armazenado (caracteres) | Associação |
|---|---|---:|---|
| `20261116030603` | `202611150001_initial_schema` | 10.492 | Arquivo atual #1, mesmo nome |
| `20261116030622` | `202611150002_booking_operations` | 18.191 | Arquivo atual #2, mesmo nome |
| `20261116030626` | `202611150003_notifications` | 10.199 | Arquivo atual #3, mesmo nome |
| `20261116030651` | `20261116030700_harden_security_definer_grants` | 1.139 | Histórico legado; arquivo com esse nome não está no commit atual |
| `20261117150310` | `provider_description` | 221 | Conteúdo corresponde à migration atual #4; versão/nome diferem do prefixo do arquivo |

As três primeiras entradas correspondem aos nomes das três migrations-base e seus objetos centrais existem. A entrada `provider_description` contém o mesmo SQL funcional do arquivo atual `202611160001_provider_description.sql` (coluna `providers.description` e constraint de comprimento), embora a versão remota seja `20261117150310` e o nome remoto não carregue o prefixo do arquivo.

### Divergência crítica na quarta entrada

O registro remoto `20261116030651 / 20261116030700_harden_security_definer_grants` armazena um SQL de 1.139 caracteres que faz grants/revokes pontuais. Não existe arquivo `20261116030700_harden_security_definer_grants.sql` na árvore atual nem histórico de commits para esse caminho.

O arquivo atual relacionado é `20261123133000_harden_security_definer_grants.sql` (migration #8), com conteúdo diferente e mais amplo: revoga EXECUTE de PUBLIC de todas as funções SECURITY DEFINER existentes naquele momento e depois restabelece grants específicos. Não é seguro declarar equivalência apenas pelo tema/nome. A migration #8 atual não aparece como aplicada no histórico remoto.

## 2. Inventário dos 29 arquivos da main

| # | Arquivo atual | Situação no remoto | Diagnóstico |
|---:|---|---|---|
| 1 | `202611150001_initial_schema.sql` | Aplicada | **Aplicada e consistente** em nível estrutural; versão remota registrada em timestamp posterior |
| 2 | `202611150002_booking_operations.sql` | Aplicada | **Aplicada e consistente** em nível estrutural; versão remota registrada em timestamp posterior |
| 3 | `202611150003_notifications.sql` | Aplicada | **Aplicada e consistente** em nível estrutural; versão remota registrada em timestamp posterior |
| 4 | `202611160001_provider_description.sql` | Aplicada como `provider_description` | **Aplicada e consistente** no SQL/objeto; timestamp e nome remoto divergentes do arquivo |
| 5 | `20261116035000_fix_booking_idempotency_authorization.sql` | Sem registro | **Não aplicada**; a definição remota de `create_booking` não contém as verificações de propriedade/evento que este arquivo introduz |
| 6 | `202611230001_legal_documents_and_acceptances.sql` | Sem registro | **Não aplicada**; tabelas e três RPCs legais ausentes |
| 7 | `20261123130000_social_rollout_foundation.sql` | Sem registro | **Não aplicada** |
| 8 | `20261123133000_harden_security_definer_grants.sql` | Registro legado relacionado, mas SQL diferente | **Histórico divergente**; não presumir que a versão atual esteja aplicada |
| 9 | `20261123140000_account_modes.sql` | Sem registro | **Não aplicada** |
| 10 | `20261123143000_discovery_taxonomy_service_areas.sql` | Sem registro | **Não aplicada** |
| 11 | `20261125120000_booking_multiple_services.sql` | Sem registro | **Não aplicada** |
| 12 | `20261125130000_table_privileges_matrix.sql` | Sem registro | **Não aplicada** |
| 13 | `20261125140000_harden_public_table_privileges.sql` | Sem registro | **Não aplicada** |
| 14 | `20261125153000_google_calendar_sync.sql` | Sem registro | **Não aplicada** |
| 15 | `20261127000000_booking_transition_concurrency_lock.sql` | Sem registro | **Não aplicada** |
| 16 | `20261127000100_reminder_concurrency_lock.sql` | Sem registro | **Não aplicada** |
| 17 | `20261128000000_calendar_worker_fencing.sql` | Sem registro | **Não aplicada** |
| 18 | `20261128000100_calendar_disconnect_revocation_retry.sql` | Sem registro | **Não aplicada** |
| 19 | `20261128000200_booking_definer_search_path.sql` | Sem registro | **Não aplicada**; funções SECURITY DEFINER consultadas continuam com `search_path=public` |
| 20 | `20261128000300_booking_counterparty_phone.sql` | Sem registro | **Não aplicada**; RPC `booking_counterparty_phone` ausente |
| 21 | `20261128000400_service_images_storage.sql` | Sem registro | **Não aplicada**; nenhum bucket configurado |
| 22 | `20261128000500_notification_preferences.sql` | Sem registro | **Não aplicada** |
| 23 | `20261128000600_provider_avatar_storage.sql` | Sem registro | **Não aplicada**; nenhum bucket configurado |
| 24 | `20261128000700_email_delivery_queue.sql` | Sem registro | **Não aplicada** |
| 25 | `20261128000800_email_queue_recipient_binding.sql` | Sem registro | **Não aplicada** |
| 26 | `20261129000000_rate_limit_buckets.sql` | Sem registro | **Não aplicada**; tabela e RPCs ausentes |
| 27 | `20261129000100_harden_legal_rpc_grants.sql` | Sem registro | **Não aplicada**; RPCs legais ausentes |
| 28 | `20261129120000_social_posts.sql` | Sem registro | **Não aplicada**; tabelas e bucket social ausentes |
| 29 | `20261204100000_social_engagement_schema.sql` | Sem registro | **Não aplicada**; quatro tabelas e RPCs de engajamento ausentes |

Observação: “não aplicada” significa ausência no histórico remoto e ausência dos objetos centrais consultados; não é uma prova de igualdade de todos os objetos/DDL de cada migration. A migration #5 foi adicionalmente comparada com a definição efetiva da função e mostrou divergência funcional.

## 3. Schema real consultado

- Projeto ativo e acessível para consultas.
- Existem 8 tabelas de aplicação em `public`: `profiles`, `providers`, `services`, `availability_rules`, `availability_exceptions`, `bookings`, `booking_events`, `notifications`.
- RLS está habilitado nas tabelas de aplicação listadas.
- Foram encontradas 18 policies nas tabelas centrais, sem policies de social.
- Trigger não interno encontrado em `public`: `booking_events_notify`.
- Não existem `rate_limit_buckets`, `legal_documents`, `legal_acceptances`, `social_posts`, `social_post_media`, `social_follows`, `social_reactions`, `social_saves` ou `social_comments`.
- As três RPCs legais, as RPCs de rate limit, as RPCs sociais e `booking_counterparty_phone` não foram encontradas.
- `storage.buckets` retornou vazio; não foram encontradas policies em `storage`.
- Funções SECURITY DEFINER centrais consultadas (`create_booking`, `transition_booking`, `expire_stale_bookings`, `create_booking_reminders`, `get_provider_schedule`, helpers de notificação) usam `search_path=public`, não o `pg_catalog, public` previsto no hardening mais recente.
- A definição atual de `create_booking` permite replay por `external_event_id` sem validar que o evento é `booking.created` e que a reserva retornada pertence a `auth.uid()`. A migration #5 da main adiciona essas verificações, mas não consta no histórico e seu comportamento não está presente no banco. Este é um bloqueio de segurança independente da divergência de nomenclatura.

## 4. Ambiente local e hashes

A tentativa de clonar o repositório para `/tmp/marcou-audit` falhou por indisponibilidade de resolução DNS para `github.com` no ambiente de execução. Portanto, **não foram executados**:
- `npm ci --no-audit --no-fund`;
- `npm run migrations:report`;
- SHA-256 local dos 29 arquivos;
- comparação dos quatro SHA-256 esperados para migrations 26–29;
- `npm run test:db`.

Os hashes esperados fornecidos na tarefa não foram declarados aprovados. O teste local fica **Bloqueado / Não executado**, não aprovado.

## 5. Testes funcionais

Os testes funcionais de rate limit, RPCs legais, Storage, social, RLS entre usuários A/B, reservas e regressões não foram executados porque a reconciliação do histórico falhou no gate obrigatório. Não foram criados usuários fictícios nem gravados dados. Não houve teste de API com credenciais de usuário.

| Área | Resultado |
|---|---|
| Reconciliação das cinco entradas | **Bloqueado** — entrada legada de hardening sem arquivo correspondente |
| Schema estrutural base | **Parcial** — oito tabelas centrais existem; não houve diff completo de todos os objetos |
| Migration 5 / autorização de replay | **Falhou** — definição real não contém as verificações da migration atual |
| Migration 26 / rate limit | **Não executado** — objetos ausentes |
| Migration 27 / RPCs legais | **Não executado** — funções ausentes |
| Migration 28 / social posts e Storage | **Não executado** — tabelas/bucket ausentes |
| Migration 29 / engajamento | **Não executado** — tabelas/RPCs ausentes |
| Testes locais `test:db` | **Bloqueado** — clone indisponível por DNS |
| Acesso à produção | **Somente leitura** — histórico e metadados/schema consultados; nenhuma escrita ou migration aplicada |

## 6. Variáveis e flags

- `RATE_LIMIT_HASH_SECRET`: necessária apenas se o deploy de produção for configurado para usar segredo HMAC dedicado; o runbook anterior indica fallback para a service-role. A configuração real da aplicação não foi inspecionada nesta auditoria.
- `HEALTH_CHECK_SECRET`: necessária para chamadas protegidas de health check profundo; a presença/valor não foi inspecionada.
- `MARCOU_SOCIAL_BACKEND_ENABLED`: não foi habilitada nem alterada. O estado da variável na plataforma de deploy não foi inspecionado.

Nenhum valor de segredo foi consultado ou incluído neste relatório.

## 7. Plano seguro de desbloqueio

1. Identificar e obter confirmação explícita do responsável sobre uma ref Supabase separada de PRODUÇÃO. Até isso ocorrer, não há STAGING confirmado e nenhum teste remoto com escrita pode ser realizado.
2. Recuperar o arquivo SQL exato que originou a entrada remota `20261116030651 / 20261116030700_harden_security_definer_grants`, ou uma evidência de auditoria que prove sua origem e intenção. Não criar registro manual nem editar o histórico.
3. Comparar o conteúdo remoto de cada migration aplicada com o arquivo exato que foi executado, especialmente #2, #3, #4 e o hardening legado.
4. Resolver a divergência da migration #5: verificar por que a função remota não contém as verificações de autorização que a migration atual exige. Não corrigir via SQL Editor; primeiro reconstruir a sequência oficial e o plano de migração.
5. Disponibilizar ambiente com DNS/rede para GitHub, fazer checkout do SHA exato e executar `npm ci`, `migrations:report`, SHA-256 e `test:db`.
6. Repetir o diff completo de tabelas, colunas, constraints, índices, funções, grants, RLS, policies, triggers e Storage.
7. Somente após aprovação documentada do histórico e confirmação do projeto separado de PRODUÇÃO, realizar precheck e planejar `supabase db push` uma migration por vez nesse PRODUÇÃO, com validação após cada uma. Produção exige autorização específica posterior.

## 8. Riscos, rollback e critérios

- Risco P0: replay de reserva sem validação de propriedade na função remota.
- Risco P1: hardening de SECURITY DEFINER incompleto/desatualizado; funções ainda com `search_path=public`.
- Risco P1: histórico remoto não reproduz a sequência da main; não se sabe se há migrations aplicadas fora do histórico oficial.
- Risco P1: ausência de rate limit e restrição de RPCs legais.
- Risco P1: estrutura social e Storage ainda ausentes.
- Rollback: **não proposto nem executado** nesta etapa. Para migrations futuras, preparar rollback individual revisado e considerar impacto de dados antes de qualquer aplicação; não presumir que DROP de tabelas/buckets seja seguro.
- Janela sugerida para eventual execução de PRODUÇÃO: somente após reconciliação aprovada, em janela acompanhada com snapshot/backup verificado e responsável disponível. A auditoria foi feita em produção somente com consultas read-only. Nenhuma janela de escrita em produção é sugerida ou autorizada.
- GO exige: histórico explicado; correspondência comprovada; diff de schema sem drift inesperado; migrations e hashes conferidos; grants/RLS/Storage corretos; `test:db` verde; testes funcionais críticos aprovados.
- NO-GO permanece se qualquer divergência não explicada, falha de autorização, teste crítico não executado ou evidência insuficiente persistir.

**Conclusão:** NO-GO em PRODUÇÃO. A ref consultada é produção; houve acesso somente para leitura, sem escrita ou aplicação de migrations. As migrations 26–29 permanecem bloqueadas.
