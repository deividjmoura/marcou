# Marcou

Plataforma de agendamento online para prestadores de serviços.

**Aplicação publicada:** https://marcoou.netlify.app

## Evolução: Marcou Social

O roadmap para transformar o Marcou em uma rede social de serviços integrada ao
motor de agendamentos está na [Issue #72](https://github.com/deividjmoura/marcou/issues/72).
A implementação será incremental; a stack e o motor de reservas atuais continuam
canônicos.

- [Decisão de arquitetura](docs/DECISAO-ARQUITETURA-MARCOU-SOCIAL.md)
- [Árvore de milestones, issues e PRs](docs/ROADMAP-MARCOU-SOCIAL.md)
- [Prompt para agentes colaboradores](docs/PROMPT-AGENTE-MARCOU-SOCIAL.md)
- [Taxonomia e áreas de atendimento](docs/DISCOVERY-TAXONOMY.md)

## Stack

- Next.js 16 (App Router) + React 19 + TypeScript.
- Supabase Auth (e-mail/senha e Google) + PostgreSQL.
- Supabase Storage (comprovantes privados, a configurar).
- Vitest para testes de domínio e PostgreSQL embutido para integração.

## Requisitos

- Node.js 22 ou superior.
- npm 10 ou superior.
- Projeto Supabase próprio para habilitar autenticação e persistência.

## Desenvolvimento local

```bash
npm ci --no-audit --no-fund
cp .env.example .env.local
npm run dev
```

Preencha `.env.local` com a URL e a publishable key do projeto Supabase. Não
coloque chaves secretas ou service-role no navegador nem no repositório.

## Comandos

```bash
npm run dev              # ambiente de desenvolvimento
npm run check:changelog  # valida formato e exigência de CHANGELOG.md
npm run lint             # eslint
npm run typecheck        # tsc --noEmit
npm run test             # testes de domínio (vitest)
npm run test:coverage    # testes com pisos de cobertura (G9)
npm run test:db          # integração PostgreSQL + RLS/rate limiting
npm run test:db          # testes de integração em PostgreSQL real (embedded-postgres)
npm run build            # build de produção
```

## Processo obrigatório de Changelog

Toda Pull Request com mudanças **funcionais**, **visuais**, **estruturais** ou de
**banco de dados** deve atualizar [`CHANGELOG.md`](CHANGELOG.md) na seção
`## [Unreleased]` antes da revisão. O CI executa `npm run check:changelog`
automaticamente em toda PR contra `main`. Consulte as diretrizes completas em
[`CONTRIBUTING.md`](CONTRIBUTING.md).

## Banco de dados

As migrations estão em `supabase/migrations/`:

1. `202611150001_initial_schema.sql` — perfis, prestadores, serviços, regras e
   exceções de disponibilidade, agendamentos, eventos de auditoria, RLS e a
   constraint GiST que impede intervalos ativos sobrepostos por prestador.
2. `202611150002_booking_operations.sql` — operações transacionais
   (`create_booking`, `transition_booking`, `expire_stale_bookings`,
   `get_provider_schedule`), grants e a configuração de expiração por prestador.
3. `202611150003_notifications.sql` — notificações no aplicativo: tabela,
   RLS, trigger sobre `booking_events`, RPC de lembrete e RPCs para marcar como
   lida. Detalhes em `docs/NOTIFICACOES.md`.
4. `202611160001_provider_description.sql` — frase pública opcional do negócio.
5. `20261116035000_fix_booking_idempotency_authorization.sql` — autorização
   obrigatória antes de reproduzir resultados idempotentes de booking.
6. `202611230001_legal_documents_and_acceptances.sql` — metadata versionada dos
   documentos e recibos de aceite protegidos por RLS/RPC. As versões semeadas
   são minutas e não exigem aceite.
7. `20261123130000_social_rollout_foundation.sql` — feature flags sociais
   fail-closed, ambiente por projeto, coortes/overrides privados e avaliadores
   server-side. Convenções e rollback em `docs/FUNDACAO-ROLLOUT-SOCIAL.md`.
8. `20261123133000_harden_security_definer_grants.sql` — remove o grant implícito
   de `PUBLIC` das funções privilegiadas e restabelece a matriz de menor
   privilégio descrita em `docs/SECURITY-DEFINER-GRANTS.md`.
9. `20261123140000_account_modes.sql` — preferência privada de navegação entre
   os espaços Cliente e Profissional, sem transformar preferência em autorização.
   Detalhes em `docs/IDENTITY.md`.
10. `20261123143000_discovery_taxonomy_service_areas.sql` — catálogo versionado,
    modalidades de serviço, áreas aproximadas, moderação e projeção pública
    mínima. Detalhes em `docs/DISCOVERY-TAXONOMY.md`.
11. `20261125120000_booking_multiple_services.sql` — reservas com um ou mais
    serviços do mesmo prestador, snapshots por serviço e totais agregados
    calculados no banco. Detalhes em `docs/handoffs/21-booking.md`.
12. `20261125130000_table_privileges_matrix.sql` — matriz canônica de
    privilégios de tabelas/views de `public`. Detalhes em
    `docs/handoffs/privilegios-tabelas.md`.
13. `20261125140000_harden_public_table_privileges.sql` — `revoke all` +
    `grant` exato nas 8 tabelas legadas: sem `TRUNCATE`/`REFERENCES`/`TRIGGER`
    para clientes e escrita só onde há política (#125).
14. `20261125153000_google_calendar_sync.sql` — conexão OAuth cifrada, outbox
    transacional, vínculo de eventos e worker de sincronização unidirecional.
    Detalhes em `docs/CALENDAR-INTEGRATION.md`.
15. `20261127000000_booking_transition_concurrency_lock.sql` — lock de
    concorrência em `transition_booking`.
16. `20261127000100_reminder_concurrency_lock.sql` — `FOR UPDATE SKIP LOCKED` e
    idempotência por fuso em `create_booking_reminders`.
17. `20261128000000_calendar_worker_fencing.sql` — lease token por claim e
    fencing para impedir ack tardio de worker após reclaim.
18. `20261128000100_calendar_disconnect_revocation_retry.sql` — preserva o
    refresh token até a revogação no Google ser confirmada e endurece o
    `search_path` das funções Calendar.
19. `20261128000200_booking_definer_search_path.sql` — fixa
    `search_path = pg_catalog, public` nas 5 funções `SECURITY DEFINER` de
    reservas multi-serviço.
20. `20261128000300_booking_counterparty_phone.sql` — RPC restrita aos
    participantes da reserva para atalhos de contato via WhatsApp.
21. `20261128000400_service_images_storage.sql` — coluna `services.image_path`,
    bucket público `service-images` e políticas de Storage. Detalhes em
    `docs/MIDIA-SERVICOS.md`.
22. `20261128000500_notification_preferences.sql` — preferências de notificação
    por usuário (`notification_preferences`), RLS e respeito a eventos
    obrigatórios em triggers/lembretes. Detalhes em `docs/NOTIFICACOES.md`.
23. `20261128000600_provider_avatar_storage.sql` — coluna
    `providers.avatar_path` e políticas de avatar no bucket `service-images`.
    Detalhes em `docs/MIDIA-SERVICOS.md`.
24. `20261128000700_email_delivery_queue.sql` — fila idempotente server-only
    para entregas de e-mail transacional (sem PII/corpo; desligada por padrão).
    Detalhes em `docs/ADR-EMAIL-PROVEDOR.md`.
25. `20261128000800_email_queue_recipient_binding.sql` — vincula destinatário
    da fila de e-mail ao cliente ou dono da reserva e reafirma grants exclusivos
    de `service_role`.

As regras de escrita ficam no banco, em funções `security definer` com
verificações explícitas de autorização. As políticas RLS permitem leitura
autorizada, mas não existem políticas de escrita direta para agendamentos: o
navegador não consegue forjar preço, expiração ou status confirmado.

A integração Calendar permanece desativada por padrão e exige configuração de secrets e scheduler externo. Não aplique migrations em produção sem autorização.

## Motor de reservas

O núcleo é descrito em `docs/MOTOR-RESERVAS.md`. Resumo:

- A disponibilidade é projetada por `generateSlots` (domínio puro, testado) e
  confirmada no banco por `create_booking`, que valida expediente, expira
  reservas vencidas conflitantes e insere a reserva com snapshot do serviço.
- A constraint de exclusão GiST + `pg_advisory_xact_lock` por prestador impedem
  dupla marcação, inclusive sob requisições simultâneas.
- Uma reserva pode combinar 1 a 20 serviços ativos do mesmo prestador: duração
  e preço são somados no banco, o intervalo ocupado é a soma das durações mais o
  intervalo do último serviço, e o intervalo combinado é validado por completo;
  reservas de serviço único seguem compatíveis.
- Transições de estado (`pending_payment`, `pending_review`, `confirmed`,
  `cancelled`, `expired`) são aplicadas por `transition_booking`, com
  autorização, validade e auditoria.
- A expiração libera o horário sem apagar o histórico e é registrada em
  `booking_events`.

## Fluxo implementado

1. Cadastro e login do prestador (e-mail/senha e Google).
2. Criação e configuração do negócio (nome, slug, fuso, prazo da reserva).
3. Cadastro de serviços (duração, preço, sinal, intervalo e, sob rollout,
   categoria/modalidades).
4. Gestão de áreas aproximadas e sugestões moderadas de categoria sob a flag
   `social_discovery`.
5. Expediente semanal, vigências e exceções (bloqueio/horário especial).
6. Página pública `/p/[slug]` com os serviços do negócio.
7. Escolha de serviço, data e horário pelo cliente.
8. Criação da reserva temporária e página de acompanhamento `/reserva/[id]`.
9. Painel do prestador com agendamentos, confirmação e cancelamento.
10. Notificações no aplicativo (`/notificacoes`) para cliente e prestador,
   geradas pelos eventos de agendamento.

## Documentos e políticas

As rotas `/documentos`, `/termos`, `/privacidade`,
`/diretrizes-da-comunidade` e `/politica-de-conteudo-e-avaliacoes` publicam
versões auditáveis dos textos. As versões atuais são **minutas não vigentes** e
não exigem aceite. A infraestrutura de aceite registra usuário, versão, hash e
instante somente para uma versão futura publicada, efetiva e marcada como
obrigatória. Consulte `docs/legal/README.md` e o checklist antes de promover
qualquer documento.

## Notificações

Cada mudança de estado do agendamento gera notificações para os destinatários
corretos (criação, comprovante, confirmação, cancelamento, expiração e
lembretes). As mensagens ficam em `/notificacoes`, com contador de não lidas no
painel, em "Meus agendamentos" e na página da reserva. O acesso é isolado por
RLS: cada usuário só lê e marca as próprias notificações.

Lembretes são criados por `create_booking_reminders(24)` via rota protegida
`GET /api/cron` (PR #38, fail-closed com `CRON_SECRET` e ainda sem scheduler
externo ativado). A expiração periódica de holds é separada e fica em
`.github/workflows/booking-expiration.yml` (PR #128, desligado por padrão).
E-mail não está implementado: nenhuma infraestrutura de envio está configurada
e nenhuma credencial foi criada.

## Plataforma e operação

O inventário técnico, a matriz de variáveis de ambiente (`PUBLIC` vs
`SERVER-ONLY / SECRET`), o fluxo de deploy e rollback na Netlify, os mecanismos
canônicos de schedulers e o checklist de provisionamento estão documentados em:

- [Roteiro de teste real em produção (pós-Rodada 7)](docs/TESTE-REAL-PRODUCAO.md)
- [Plataforma, ambientes e operação](docs/PLATFORM.md)
- [Scheduler de expiração de holds](docs/BOOKING-EXPIRATION-SCHEDULER.md)
- [Notificações e scheduler de lembretes](docs/NOTIFICACOES.md)

## Pendências

- Provisionar o projeto Supabase e rodar as migrations em ambiente de
  desenvolvimento.
- Definir provedor de pagamento e fluxo real de comprovante (upload/validação).
- Definir provedor de WhatsApp e integração com Google Calendar.
- Configurar tarefa agendada para `expire_stale_bookings()` (a criação de
  reservas já expira conflitos imediatos).
- Configurar tarefa agendada para `create_booking_reminders()` (lembretes de
  agendamentos confirmados).
- Implementar e-mail de notificações quando houver provedor configurado.
- Revisar política de cancelamento/reembolso e prazo da reserva temporária.
