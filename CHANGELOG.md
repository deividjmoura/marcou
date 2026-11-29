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

### Changed

### Fixed

### Removed

### Security

## [0.1.0] - 2026-11-15

### Adicionado

- Base do projeto Marcou (agendamentos, identidade, painel).
