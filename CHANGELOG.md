# Changelog

Todas as mudanças funcionais, visuais, estruturais, de segurança ou de banco de
dados do Marcou são registradas neste arquivo.

O formato segue os princípios de [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).
Toda Pull Request com mudanças relevantes deve atualizar a seção `## [Unreleased]`
(consulte [CONTRIBUTING.md](CONTRIBUTING.md)).

## [Unreleased]

### Adicionado

- Papéis combináveis e perfil público (Issue #83, fatia inicial):
  - Módulo de domínio `src/domain/identity/slug.ts` com normalização (diacríticos, espaços, hífens), lista de slugs reservados (rotas da aplicação + marca) e validação 3–48 caracteres.
  - `providerInputSchema` passa a rejeitar handles reservados (`admin`, `login`, `painel`, `marcou`, etc.) e normaliza o slug antes de persistir.
  - Testes unitários de normalização e palavras reservadas.
  - Documentação em `docs/IDENTITY.md` e `docs/handoffs/ISSUE-83-IDENTITY-SLICE.md`.
  Nenhuma migration aplicada em remoto; nenhuma mudança no motor de reservas.

- Tema claro/escuro/automático (Issue #121): cookie `marcou-theme`, resolução de `prefers-color-scheme` antes da hidratação, seletor global acessível e cores de estados/telas migradas para tokens semânticos.
- ADR de pagamentos `docs/ADR-PAGAMENTOS.md` (Issue #28): separa a máquina de estados financeira do estado da reserva, recomenda Pix manual na Fase 1 e compara Asaas, Mercado Pago e Efí para futura Fase 2, com riscos, controles e decisões do responsável. Somente documentação; nenhuma integração ou transação foi ativada.
- ADR de segurança da demo do feed `docs/ADR-DEMO-FEED-LOCKS.md` (Issue #132): define gate duplo Deploy Preview + flag explícita, geração condicional para excluir fixtures do bundle de produção, isolamento sem Supabase/Auth e testes de não vazamento. Somente desenho; implementação segue bloqueada pelo feed funcional.
- Preparação pura da Fase 2 de E2E (sem novas dependências nem alterações de CI — Issue `#31`):
  - Módulo `src/lib/e2e-smoke.ts` e suíte `src/lib/e2e-smoke.test.ts` (11 testes Vitest) entregando trava fail-closed `assertSafeE2EEnvironment()` (bloqueia `peornypgltuueubmsucm` e `marcoou.netlify.app`, aponta probe `webServer` para `GET /api/health`), cálculo determinístico de data no fuso `America/Sao_Paulo` (`pickDeterministicE2EDate()`) e gerador de massa isolada RFC 2606 `.test` (`buildSmokeFixture()`) validado contra os schemas Zod reais e `aggregateBookingServices()`.
  - Seção 5 de `docs/ADR-E2E.md` com blueprint pronto de `supabase/config.toml` mínimo (Opção A), job `e2e` no CI e checklist em 4 passos para execução imediata pós-`OWNER_DECISION`.
  - Atualização de `docs/TESTE-REAL-PRODUCAO.md`, `docs/PLATFORM.md` e `README.md` para as 25 migrations na `main`.
- Foto do perfil profissional na página pública e no painel (Issue #53).
- Preferências de notificação por usuário, evento e canal (Issue `#13`).
- Endpoint de saúde `GET /api/health` e política de cache (Issue `#20`).
- Sistema tipográfico inicial e tokens semânticos (Issue `#27`).
- Atalhos WhatsApp e imagens de serviços.
- Documentação operacional em `docs/PLATFORM.md` e consolidação social.

### Alterado

- Documentação e hardening de CI/schedulers conforme entradas já presentes na `main`.

### Corrigido

- Normalização WhatsApp e redirect pós-reserva (conforme entradas já presentes na `main`).

> Nota: histórico completo de Unreleased da `main` permanece a fonte canônica; esta entrada #83 é a adição desta PR. Em caso de merge, reconcilie Unreleased com a `main` se outras PRs tiverem entrado no meio tempo.
