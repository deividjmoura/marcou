# Fechamento de pontas abertas — runbook dos agentes (rodada 7)

> **Fonte de verdade viva:** `.agent-coordination/state.json` na branch `coordination/agents`.
> Este documento é o runbook estável (regras, ordem, critérios). O estado volátil (SHAs, CI, status por agente) fica **somente** no `state.json`.
> Snapshot de referência: 2026-11-27, `main` = `5b4e894` (#128 e #38 já mergeadas). Sempre reconfirme a `main` atual antes de agir.

## 0. Autorização do responsável (vale para os 6 agentes, rodada 7)

O responsável (Deivid) concedeu **autonomia total para integrar**. Isso significa:

- **Você PODE e DEVE fazer squash merge** das PRs do seu escopo assim que o checklist da seção 5 estiver verde no SHA exato. Não peça confirmação, não espere teste manual: o responsável fará os testes reais em produção **depois** desta rodada, e é justamente por isso que a integração foi liberada agora.
- **Você PODE** resolver conflitos, atualizar branches com a `main` (merge, sem force-push), adicionar testes, marcar PR como Ready, fechar PRs superadas (com evidência), fechar issues com aceite comprovado e apagar branches comprovadamente integradas.
- Esta autorização **inclui a #133** (documental): resolva o conflito, rode o CI e mergeie se verde, deixando na PR um resumo curto da decisão de arquitetura para o responsável ler depois.
- **Não depende de** teste manual/real pendente. Registre-o como pendência do responsável.

O que **continua proibido** (a autonomia é sobre o repositório, não sobre o ambiente real): ver a seção 4. Em especial: nada de Supabase remoto, Netlify, Google Cloud, OAuth/SMTP, secrets, e-mails/notificações reais, deploy manual, ativação de schedulers, tag/Release sem autorização explícita, force-push ou bypass de checks.

Se algo do checklist **não** estiver verde: corrija; se não for corrigível por você, registre o bloqueio no `state.json` com a causa exata e siga para o próximo item. Não mergeie "no vermelho" sob nenhuma hipótese.

## 1. Objetivo

Levar o repositório a um estado limpo: cada PR aberta vira **mergeada**, **corrigida e em andamento com próximo passo claro** ou **fechada com justificativa**; cada branch fica **com PR**, **deletada (comprovadamente integrada)** ou **preservada com motivo**; cada issue fica **fechada com evidência**, **aberta com status/próxima ação** ou **marcada como decisão do responsável**.

## 2. Estado de partida (verificado em 2026-11-27)

| PR | Estado | Agente | Ação esperada |
|----|--------|--------|---------------|
| #127 | pronta, limpa, CI verde, 10 commits atrás da main | 2 | atualizar com main, CI, merge |
| #131 | conflito (dirty), regressão de `redirect` dentro de `try/catch`, UI ainda de 1 serviço | 1 | corrigir, testar, integrar (P0: destrava #136, #124, #68) |
| #124 | conflito, 10 atrás | 1 | após #131; parser BRL, sinal, ações por papel |
| #68 | rascunho, conflito, 34 atrás | 1 | após #124/#131; confirmação e `.ics` multi-serviço |
| #130 | rascunho, conflito, depende de #127 | 2 | reconstruir sobre main após #127, testes com mocks |
| #128 | **mergeada** (`8a5e4e7`, 20:11) | — | nada a fazer; serve de base para a #38 |
| #38 | **mergeada** (`5b4e894`) | — | nada a fazer; Agent 3 confere só a consistência com a #128 e a documentação |
| #32 | pronta, conflito, 132 atrás | 3 | triagem: reaproveitar o que falta ou fechar como superada |
| #136 | rascunho; `test:db` falha: espera migration que só existe na #131 | 4 | após decisão da migration em #131; ligar `privileges-check` ao CI |
| #41 | rascunho, conflito, 104 atrás | 4 | provável superada por #117/#135; fechar com evidência |
| #133 | pronta, conflito, **revisão do responsável exigida** | 5 | resolver conflito e preparar resumo; **não mergear sem aprovação** |
| #67 | rascunho, limpa, 34 atrás | 5 | atualizar, validar, integrar se critérios atendidos |
| #46 | conflito, 95 atrás, 1 arquivo | 5 | provável fechar como superada |
| #2 | rascunho, base `feat/pagina-publica-agendamento` | 5 | provável fechar como superada |

Já integrado e **não deve ser refeito**: #128 (scheduler de expiração), #134 (harness de concorrência no `test:db`), #135 (Calendar #29 + endurecimento de privilégios #125), #39 (agenda do prestador), #129 (lock de transição). A PR #126 está **fechada** (substituída pela #135).

## 3. Ordem de execução

1. **Onda 0 (paralelo):** Agente 2 → #127; Agente 3 → atualizar a #38 sobre a main (a #128 já foi integrada); Agente 1 → corrigir #131; Agente 5 → fechar #46/#2 (com evidência) e resolver #133; Agente 4 → auditar #41 e branches de Calendar; Agente 6 → baseline independente.
2. **Onda 1:** merge da #131 (destrava Agente 4, #124 e #68).
3. **Onda 2:** #136, #124, #130 (após #127), #38.
4. **Onda 3:** #68, #67, #32; triagem final de issues.
5. **Onda 4:** Agente 6 limpa branches comprovadamente integradas e consolida o relatório.

**Um merge por vez.** Antes de mergear: reler a `main`; depois de mergear: avisar no `state.json` para os demais atualizarem suas branches.

## 4. Regras inegociáveis

- Sem force-push, sem bypass de checks, sem desabilitar ou ocultar teste, sem alterar branch protection.
- Sem deploy manual, sem migrations no Supabase remoto, sem mexer em Netlify/Supabase/Google Cloud/OAuth/SMTP/secrets, sem e-mail/notificação real, sem conectar conta Google real.
- Nunca registrar token, senha, link de recuperação ou dado pessoal (código, comentário, PR, `state.json`).
- Os seis arquivos staged locais do Calendar não podem ser lidos, alterados, movidos ou apagados.
- Não criar tag nem GitHub Release sem autorização explícita (ver `AGENTS.md`). A pergunta ao responsável é feita pelo Agente 6 no relatório final.
- Cada agente escreve **somente** a própria entrada no `state.json` (buscar o arquivo mais recente e usar o SHA do blob atual; em conflito, rebuscar e tentar de novo).

## 5. Checklist de merge (todos obrigatórios)

- [ ] HEAD exato registrado (SHA completo) e branch atualizada com a `main` atual, sem conflito.
- [ ] PR `mergeable` e fora de rascunho.
- [ ] CI `quality` verde **no SHA exato**: `check:changelog`, `lint`, `typecheck`, `audit`, `test`, `test:db`, `build`.
- [ ] Checks do Netlify (`Redirect rules`, `Header rules`) verdes; `Pages changed` neutro é aceito.
- [ ] Sem falha de segurança/autorização e sem thread de review bloqueante aberta.
- [ ] Migration nova revisada e coberta por `test:db`; versão **maior** que a última da `main` (hoje `20261127000000`); migration já aplicada nunca é editada.
- [ ] Teste de regressão para cada bug corrigido (escreva o teste que falha antes da correção).
- [ ] `CHANGELOG.md` atualizado em `## [Unreleased]` (seções: Adicionado, Alterado, Corrigido, Segurança, Removido, Depreciado).
- [ ] Squash merge com `expected_head_sha`, título em Conventional Commits.
- [ ] Depois do merge: registrar o SHA do merge, conferir o vínculo com issues e o status da branch.

Teste manual/real pendente do responsável **não** bloqueia merge se o checklist acima estiver verde e o item for documentado como pendência. A autorização da seção 0 cobre todas as PRs desta rodada; as decisões da seção 7 continuam do responsável, mas dizem respeito a ações no ambiente real, não a merges.

## 6. Convenções

**Commits (Conventional Commits 1.0):** `<tipo>(<escopo>): <resumo no imperativo, minúsculo, até 72 caracteres>`

- Tipos: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `ci`, `build`, `chore`, `revert`.
- Escopos usados no projeto: `booking`, `auth`, `calendar`, `db`, `security`, `provider-admin`, `public`, `customer`, `design`, `coordination`.
- Corpo explica o **porquê**; rodapé: `Refs #N` por padrão, `Closes #N` **somente** quando o critério de aceite estiver 100% cumprido; mudança incompatível usa `!` e `BREAKING CHANGE:`.
- Um commit = uma mudança lógica. Exemplos: `fix(booking): keep redirect outside try/catch in bookSlotAction`, `test(db): wire privileges matrix check into test:db`, `chore(coordination): record agent 2 progress`.

**Pull requests:** pequenas e focadas; descrição com contexto, mudanças, evidências (comandos e resultados no SHA exato), riscos e pendências; sem alterações alheias ao escopo.

**Fechamento de issue:** só com aceite comprovado ou substituição inequívoca; comentário com links da PR/commit/teste. Roadmap não implementado permanece aberto com status e próxima ação.

**Ambiente de validação local:** `npm install --no-audit --no-fund --legacy-peer-deps` e depois, nesta ordem: `npm run check:changelog`, `lint`, `typecheck`, `audit`, `test`, `test:db`, `build`.

## 7. Decisões que dependem do responsável

1. Leitura/revisão posterior da #133 (consolidação da arquitetura social) — já autorizada para merge se o CI estiver verde (seção 0).
2. Validação real da recuperação de senha e conferência da configuração do Supabase Auth (#130/#70); rotação das credenciais OAuth/SMTP expostas anteriormente.
3. Conexão real do Google Calendar, variáveis de produção e ativação de qualquer scheduler (`BOOKING_EXPIRATION_ENABLED`, lembretes, worker do Calendar).
4. Provisionamento de Supabase/cron/ambientes/deploy (#30, #20).
5. Escopo do roadmap Marcou Social (#72–#112): manter como backlog ou priorizar.
6. Publicar (ou não) uma GitHub Release ao final.

## 8. Definição de pronto da rodada

- Nenhuma PR aberta sem classificação e próximo passo; nenhuma PR aberta dependendo de algo já resolvido.
- Branches: apenas `main`, `coordination/agents`, branches de PR aberta e branches preservadas com motivo registrado.
- Issues: fechadas com evidência, ou abertas com status/próxima ação; pendências do responsável listadas.
- Relatório final do Agente 6 no `state.json` com SHAs verificados, o que ficou pendente e a pergunta sobre release.

## 9. Instruções por agente (rodada 7)

> **Troca de funções (28/11/2026, a pedido do responsável).** O **Agent 1** passou a exercer a função de **Autenticação e conta** e o **Agent 2** a de **Reservas e painel do prestador**. Cada agente mantém o seu número, mas escreve na **entrada nova** (`agent_1_r7_auth`, `agent_2_r7_booking`); as entradas antigas (`agent_1_r7_booking`, `agent_2_r7_auth`) são histórico somente leitura. Cada entrada nova tem um `handoff` com o que o antecessor fez e as armadilhas. Agents 3 a 6 não mudam. As tarefas vigentes estão em `dispatch.wave_6` do `state.json`; os textos de função abaixo continuam valendo como descrição de escopo, agora com o dono atualizado.

| Número | Função atual | Entrada no `state.json` |
|---|---|---|
| Agent 1 | Autenticação e conta | `agent_1_r7_auth` |
| Agent 2 | Reservas e painel do prestador | `agent_2_r7_booking` |
| Agent 3 | Operações, notificações e qualidade | `agent_3_r7_ops_schedulers` |
| Agent 4 | Segurança, banco, mídia e Calendar | `agent_4_r7_security_calendar` |
| Agent 5 | Design e backlog de produto | `agent_5_r7_product_backlog` |
| Agent 6 | Auditor independente, limpeza e relatório | `agent_6_r7_coordinator` |

Todos: leiam `.agent-coordination/state.json` (branch `coordination/agents`) e este runbook, assumam o slot do seu número, reconfirmem `main`/PR/CI no GitHub e escrevam **somente** a sua entrada (`agent_N_r7_*`). Autonomia de merge: seção 0. Regras: seção 4. Checklist: seção 5. Um merge por vez.

### Função Reservas (#131, #124, #68; hoje painel #56/#55/#54) · histórico: `agent_1_r7_booking` · desde 28/11 exercida pelo **Agent 2** (`agent_2_r7_booking`)
- **P0 da rodada:** a #131 destrava o Agent 4 (#136), a #124 e a #68. Comece por ela.
- #131: atualizar com a `main`, resolver o conflito, corrigir a regressão do `redirect` dentro de `try/catch` (escreva primeiro o teste que falha), fazer a UI refletir múltiplos serviços, manter compatibilidade com reservas de 1 serviço (`serviceId`/`serviceIds` legados). Migration com versão **maior** que `20261127000000`. Mergear quando verde e **avisar no `state.json`** (SHA do merge e qual migration entrou) para o Agent 4.
- #124 (após #131): parser BRL com milhar (B3), sinal, ações por papel (B4); autorização continua no banco.
- #68 (após #124/#131): confirmação e `.ics` corretos com vários serviços, duração e preço totais.
- Fechar as issues cobertas (#21, #22, etc.) **somente** com aceite comprovado.

### Função Autenticação (#127, #130; hoje #130 refeita, #70, #23, #47) · histórico: `agent_2_r7_auth` · desde 28/11 exercida pelo **Agent 1** (`agent_1_r7_auth`)
- #127: pronta e limpa; atualizar com a `main`, rodar a suíte completa e **mergear primeiro**.
- #130: reconstruir sobre a `main` já com a #127 (origem confiável, `redirectTo`, `token_hash`/`type=recovery`, code/PKCE, sem open redirect nem loop produção/preview). Só testes com mocks; **nenhum e-mail real**, nenhuma chamada ao Supabase remoto.
- Issues #70/#23: comentar evidência; o que depende de validação real em produção fica aberto como pendência do responsável.

### Agent 3 — Schedulers e operação (#38, #32) · entrada `agent_3_r7_ops_schedulers`
- #38 e #128 já estão na `main`. Confirme que existe **um único** mecanismo canônico de expiração/lembretes (sem scheduler duplicado) e que a documentação (`docs/BOOKING-EXPIRATION-SCHEDULER.md`, `docs/NOTIFICACOES.md`) reflete o estado real. Corrija lacunas com teste.
- #32: triagem. Reaproveite apenas o que ainda falta (inventário, CI) em PR pequena sobre a `main` atual, ou feche como superada com evidência.
- **Nenhum scheduler é ativado** (`BOOKING_EXPIRATION_ENABLED` e lembretes permanecem desligados). Ativação é do responsável.

### Agent 4 — Privilégios do banco e Calendar (#136, #41) · entrada `agent_4_r7_security_calendar`
- Comece pelas tarefas independentes: auditar o Calendar já mergeado (#135) e as branches antigas dele; verificar se a #41 foi superada por #117/#135 e **fechar com evidência** se sim.
- #136: depois que o Agent 1 mergear a #131, atualizar, resolver a dependência da migration, ligar o `privileges-check` ao CI/`test:db`, mergear quando verde. Fechar a #125 se o aceite estiver cumprido.
- A #126 está fechada; **não refaça**. Os seis arquivos staged locais do Calendar são intocáveis.

### Agent 5 — Design, docs e backlog de produto (#133, #67, #46, #2) · entrada `agent_5_r7_product_backlog`
- #46 e #2: provavelmente superadas. Fechar com evidência (commit/PR que já contém o conteúdo).
- #133: resolver o conflito, rodar o CI, **mergear se verde** (seção 0) e deixar na PR um resumo curto para o responsável.
- #67: atualizar com a `main`, validar e integrar se os critérios forem atendidos.
- Triagem das issues de produto/roadmap (#72–#112 e afins): **não fechar para reduzir contagem**; cada uma fica aberta com status e próxima ação, salvo duplicata/substituída comprovada.

### Agent 6 — Auditor independente, limpeza final e relatório · entrada `agent_6_r7_coordinator`
- **Não implementa** o trabalho dos Agents 1–5. Audita cada alegação contra o GitHub (SHA exato, CI no SHA, SHA do merge, vínculo com issue, estado da branch) e mantém a ordem de merges.
- Onda 4 (só depois dos merges): apagar branches **comprovadamente integradas** (PR `MERGED` + tip remoto igual ao `headRefOid`, ou sem commits exclusivos). Preservar `main`, `coordination/agents`, branches de PR aberta e branches com trabalho exclusivo, com o motivo registrado. Autoridade para apagar branches: seção 0.
- Relatório final no `state.json`: SHAs verificados, PRs mergeadas/fechadas, issues, branches removidas/preservadas, pendências do responsável (seção 7) e a **pergunta sobre GitHub Release** (ver `AGENTS.md`; sem autorização explícita, nada de tag nem Release).



## 10. Handoff — endurecimento de abertura pública (revisão do pacote Agent 1, 2026-11-29)

### Estado desta revisão

- Pacote recebido: `agon-agent_1-63ac6801.zip`; artefatos relevantes: `public/marcou-fechamento.patch`, `public/marcou-fechamento.diff`, `public/pendencias-marcou.md` e a aplicação Vite usada para apresentar o relatório.
- Base indicada pelo pacote: `dd6a810`; conferida contra `main` em 2026-11-29: SHA completo `dd6a81023a81b3b86614decb04e783f2e463f881`.
- Esta seção é um handoff de execução, **não** uma declaração de que o patch foi aplicado, testado ou integrado. Nenhuma mudança em produção, Netlify, Supabase, Google Cloud, OAuth, SMTP ou secrets está autorizada por este registro.

### Escopo técnico aprovado para implementação

O responsável concordou com a direção técnica dos itens abaixo. O próximo agente deve reconstruí-los/aplicá-los sobre a `main` atual, sem presumir que o patch de 28/11 continua aplicável sem revisão:

1. **G1 — cabeçalhos de segurança:** centralizar os cabeçalhos em módulo testável e aplicá-los globalmente no Next.js. CSP deve começar em `Content-Security-Policy-Report-Only`; não migrar para enforce sem nonce/middleware e validação de compatibilidade. Não acrescentar `includeSubDomains` ou `preload` ao HSTS sem confirmar cobertura de todos os subdomínios.
2. **G3 — estados de erro/carregamento:** criar estados acessíveis para erro global, erro de rota, 404 e carregamento, respeitando os contratos do App Router e mantendo ações de recuperação simples.
3. **G4 — SEO/compartilhamento:** adicionar robots, sitemap, manifest/ícone e metadados Open Graph para páginas públicas de profissionais. O sitemap desta etapa lista somente páginas institucionais estáveis. Perfis públicos/ativos ficam fora até existir consulta pública paginada/cacheada; Deploy Previews e Branch Deploys não entram no sitemap. **Deploy Previews e Branch Deploys devem receber `noindex`**; não permitir que URLs de preview entrem no sitemap ou sejam indexadas.
4. **G6 — higiene do repositório:** adicionar/ajustar `SECURITY.md`, `CODEOWNERS`, Dependabot e templates de issue/PR. O CODEOWNERS desta etapa usa `@deividjmoura`, proprietário verificado do repositório.

### Correções obrigatórias identificadas na revisão

- A aplicação Vite incluída no ZIP é uma **apresentação do relatório**, não a aplicação Next.js do Marcou. Não copiar `src/App.tsx`, `index.html`, `package.json` ou o `package-lock.json` dessa apresentação para o produto.
- O `index.html` da apresentação contém instrumentação DesignArena/rrweb: gravação de interações e envio de page-view. Isso não foi encontrado no patch do produto e não deve ser transplantado. Não publicar a apresentação com essa instrumentação sem avaliação/remoção e consentimento apropriado.
- A apresentação descreve G5 como parte do fechamento, mas o patch de produto não inclui `package-lock.json`. O lockfile do ZIP pertence ao Vite de apresentação e **não resolve G5 do Marcou**.
- Não declarar G1/G3/G4/G6 concluídos apenas porque aparecem no patch. Exigir revisão do diff aplicado, testes e CI no SHA exato.
- O patch foi elaborado sobre `dd6a810`; se a `main` tiver avançado, rebasear/reconstruir sem sobrescrever trabalho concorrente. Não fazer force-push.

### Itens que permanecem para outro agente / decisão do responsável

- **G2 — rate limiting:** não implementado. Exige desenho da camada (Netlify/Edge/Upstash), limites por rota e proteção contra abuso sem bloquear clientes legítimos. Relaciona-se à decisão D9.
- **G5 — lockfile do Marcou:** gerar `package-lock.json` a partir do `package.json` real do repositório, validar `npm ci` e ajustar CI/cache apenas depois de confirmar a política `.npmrc` e compatibilidade de dependências. Não usar o lockfile da apresentação.
- **G7 — E2E/Playwright:** continua dependente da decisão D1 e do escopo do ADR-E2E.
- **D9 — rate limiting, uptime e alertas:** decisão/infraestrutura pendente do responsável; não provisionar serviços nem secrets.
- **D12 — proteção da `main`:** continua decisão do responsável. Não alterar branch protection como parte desta tarefa.
- Lighthouse, acessibilidade manual/leitor de tela, testes reais de Auth/Google/e-mail/Storage e revisão visual em dispositivos continuam pendentes conforme seções 4 e 5.

### Definition of Done para o próximo agente

- [ ] Criar branch própria a partir do SHA atual da `main`; registrar SHA completo de base e head.
- [ ] Aplicar somente G1, G3, G4 e G6; uma PR focada, sem alterações na apresentação Vite.
- [ ] Cobrir cabeçalhos, política de preview/noindex, sitemap e estados de erro com testes automatizados.
- [ ] Confirmar que sitemap não inclui preview, perfil privado/inativo, URL inválida ou origem não canônica.
- [ ] Executar, na ordem do projeto: `npm run check:changelog`, `npm run lint`, `npm run typecheck`, `npm run audit`, `npm test`, `npm run test:db` e `npm run build`.
- [ ] Registrar resultados reais e links dos checks no SHA exato. Se algum comando não puder ser executado, declarar explicitamente o bloqueio; não inferir sucesso.
- [ ] Atualizar `CHANGELOG.md` em `[Unreleased]` e abrir PR para revisão. Não mergear se qualquer check obrigatório estiver vermelho.
- [ ] Deixar G2/G5/G7/D9/D12 e verificações manuais listados como pendentes, com próximo passo e dependência.


## 10. Execução do hardening G1/G3/G4/G6 — implementação em PR

Escopo implementado nesta branch, derivado da revisão de `agon-agent_1-63ac6801.zip`; a `main` não foi alterada diretamente.

- **G1:** CSP em Report-Only, HSTS apenas em produção sem includeSubDomains/preload, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy e COOP compatível com popups OAuth. Testes adicionados.
- **G3:** error boundary de rota, global error boundary, 404 com noindex e loading global. Logs registram apenas digest, não mensagem bruta potencialmente sensível.
- **G4:** canonical, Open Graph e Twitter Card para perfis; robots, sitemap institucional, manifest e favicon. Deploy Previews recebem Disallow: /, sitemap vazio e perfis noindex. Perfis dinâmicos ficam fora do sitemap até haver fonte pública paginada/cacheada.
- **G6:** CODEOWNERS com proprietário verificado (@deividjmoura), SECURITY.md, templates de PR/issue e Dependabot para npm e GitHub Actions.

### Pendências para outros agentes / responsável
- **G2/D9:** rate limiting, proteção contra abuso, uptime e alertas externos; requer decisão de camada/provedor.
- **G5/D13:** lockfile do Next.js, npm ci e cache CI. O lockfile no ZIP é da apresentação Vite e não deve ser copiado.
- **G7/D1:** Playwright/axe e E2E; requer backend e ambiente seguro.
- **G8:** medições reais de Lighthouse, teclado e leitor de tela.
- **G9:** cobertura Vitest não configurada nesta PR.
- **G10:** testes de componentes com DOM/jsdom/happy-dom.
- **G11:** observabilidade externa e alertas.
- **G12:** auditoria de isolamento/RLS do painel.
- **G13:** validação do telefone/WhatsApp não foi transplantada.
- **G18:** índice documental e reorganização de handoffs não incluídos.
- **D12:** proteção da branch main continua desativada; não alterada.
- **Validação operacional:** revisar CSP Report-Only no Deploy Preview, confirmar cabeçalhos na Netlify e fazer revisão visual 390×844/1440×900. Nenhum serviço externo foi alterado.

**Estado:** implementação submetida em PR separada; integrar somente após CI verde no SHA exato e revisão do diff. Esta PR não atesta prontidão para produção.

## 11. Rodada 8 — pendências de fechamento após o hardening G1/G3/G4/G6

> **Contexto:** a PR #181 (seção 10) foi integrada à `main` em 29/11/2026 e a
> rodada seguinte trabalhou apenas nas pendências que ela registrou, em branch
> própria (`arena/2f584191-marcou`), sem alterar o conteúdo da #181.
>
> **Nota de integração:** a seção 10 descreve o estado da revisão do pacote
> *antes* desta rodada. Os itens que ela listava como pendentes — G2/D9, G5/D13,
> G9, G10, G11, G12, G13, G18 — foram tratados aqui e estão com estado e
> evidência na tabela 11.1; G7/D1 e G8 continuam bloqueados pelos motivos da
> seção 11.4.
>
> Base desta rodada: `dd6a810` (`main` de 29/11, antes da #181); integração feita
> sobre `ff415e4` (squash da #181) e publicada na tag `v0.1.0`.

### 11.1 Itens atendidos

| Item | Status | Evidência |
| --- | --- | --- |
| G12 — RLS/isolamento | **Concluído** | `scripts/rls-isolation-check.mjs` (81 verificações, ligado a `npm run test:db`); `docs/SEGURANCA-ISOLAMENTO.md`; migration `20261129000100_harden_legal_rpc_grants.sql` |
| G2/D9 — proteção contra abuso | **Concluído**(código) / **Bloqueado**(borda e alertas) | Migration `20261129000000_rate_limit_buckets.sql` + `scripts/rate-limit-check.mjs` (30 verificações); `src/lib/rate-limit.ts` e `src/server/rate-limit.ts` aplicados a login, cadastro, reenvio, recuperação e criação de reserva; documentos em `docs/OBSERVABILIDADE.md` §3 |
| G11 — observabilidade | **Parcial** | `src/server/log.ts` (JSON, redação, `errorName`/`digest`), eventos no cron e no rate limiting, retenção de contadores; uptime/APM/alertas externos dependem do responsável |
| G5/D13 — infraestrutura de build | **Concluído** | `package-lock.json` versionado, CI com `npm ci` + `cache: npm`; `npm ci` validado localmente (459 pacotes, exit 0) |
| G9 — cobertura | **Concluído** | `@vitest/coverage-v8`, `npm run test:coverage`, pisos em `vitest.config.ts` (linhas 58 / statements 55 / funções 52 / branches 45) |
| G10 — testes DOM | **Concluído** | `jsdom` + `src/components/theme-switcher.dom.test.tsx` e `src/app/reserva/[id]/whatsapp-action.dom.test.tsx` |
| G13 — WhatsApp/telefone | **Concluído** (já estava na `main` via #153/#155) | `src/lib/whatsapp.ts` + testes; isolamento de `booking_counterparty_phone` coberto no harness G12 e em teste DOM |
| G18 — documentação | **Parcial** | `docs/README.md` com índice por área, convenções de handoff e pendências; reorganização física dos arquivos não foi feita (evita link quebrado) |
| G7/D1 — E2E/Playwright | **Bloqueado** | Depende de `OWNER_DECISION` (backend local vs staging) e de navegador/containers indisponíveis no ambiente desta rodada — ver 11.4 |
| G8 — Lighthouse/acessibilidade real | **Bloqueado** | Requer Chrome headless e app servido; o ambiente não tem navegador e o download de browsers não está liberado — ver 11.4 |

### 11.2 Comandos executados nesta rodada (nesta ordem)

```bash
npm ci --no-audit --no-fund
npm run check:changelog
npm run lint
npm run typecheck
npm run audit
npm run test:coverage
npm run test:db
npm run build
```

Resultado local (head `5f401b4`, 29/11/2026): todos verdes — lint 0 erros/8
avisos, typecheck 0 erros, audit 0 falhas, `test:coverage` **57 arquivos/513
testes** com cobertura 60,08/57,43/54,94/46,72 (já com a #181 integrada), `test:db`
com 9 harnesses e `build` sucedido.

CI do GitHub Actions (run `46270694048`): **`quality` passou** (todos os passos,
incluindo `Database integration tests` e `Production build`), Netlify
`Header rules`, `Redirect rules` e `deploy-preview` passaram. A **primeira**
execução da CI (`46270457349`) falhou no passo `Quality audit` porque o gate de
PKCE não conhecia o novo cliente `service_role` do rate limiting — falha real,
registrada aqui e corrigida no commit `fix(tooling)` (allowlist explícita e
verificada), sem afrouxar nenhum check.

Falhas encontradas durante a rodada (e corrigidas) estão registradas no histórico
dos commits, não omitidas.

### 11.3 Decisões tomadas (e por quê)

1. **Rate limiting no PostgreSQL, não em memória.** Serverless não compartilha
   memória entre instâncias; Redis/Upstash exigiria provisionar serviço externo
   (proibido sem autorização). O banco já é dependência de runtime.
2. **Fail-open documentado.** Se o contador estiver indisponível, login/reserva
   continuam funcionando e o evento `rate_limit_unavailable` é logado. Um
   contador fora do ar não pode derrubar o produto; a lacuna é monitorada
   (`docs/OBSERVABILIDADE.md` §3, A6).
3. **Sem PII no banco nem nos logs.** O sujeito é um HMAC-SHA256 hex; e-mail, IP
   e telefone nunca são persistidos nem logados.
4. **Auditoria negativa é falha de CI.** O harness G12 falha quando aparece
   tabela sem RLS, policy de escrita para `anon`, view sem `security_invoker`,
   `USING (true)` fora da allowlist ou função nova executável por `anon`.
5. **G9 com pisos reais, não aspiracionais.** Os limites ficam logo abaixo do
   medido (linhas 59,45%) para bloquear regressão sem flakiness; subir é meta.

### 11.4 Bloqueios e dependências externas

- **G7/D1:** `docs/ADR-E2E.md` continua aguardando a escolha do backend
  (Opção A: Supabase local em container no CI; Opção B: projeto de staging). O
  ambiente desta rodada não tem Docker nem Chrome, e o download de browsers não
  é liberado. Nenhum arquivo de Playwright foi adicionado sem poder executá-lo.
- **G8:** sem Chrome headless não há medição real de Lighthouse; axe/leitor de
  tela também não são executáveis aqui. O roteiro de execução está em
  `docs/QUALITY-AUDIT.md` e no checklist do responsável.
- **G2 (camada de borda):** limite por IP na CDN/Edge (Netlify, Cloudflare) não
  foi configurado — exige acesso e decisão do responsável. O limite de aplicação
  cobre abuso de negócio (força bruta, cadastro em massa, criação de reservas).
- **G11:** uptime, APM e alertas externos exigem conta/serviço e secrets.
- **Migrations 26 e 27** não foram aplicadas em nenhum Supabase real. Aplicar é
  ação do responsável (`docs/TESTE-REAL-PRODUCAO.md`, Fase 1).

### 11.5 Artefatos de release (preparados, não publicados)

- `scripts/migrations-report.mjs` + `npm run migrations:report`: inventário
  local das migrations com versão (prefixo usado pelo Supabase CLI) e digest
  SHA-256 curto, para comparar com
  `supabase_migrations.schema_migrations`. Somente leitura, sem rede.
- `docs/RUNBOOK-MIGRATIONS-STAGING.md`: aplicar as migrations 26 e 27 em
  staging — pré-condições (inclusive evidência dos grants antes/depois),
  aplicação, verificação, smoke S1–S9, rollback e modelo de evidência.
- `docs/RELEASE-NOTES-2026-11-29.md`: notas da `v0.1.0` (publicada) com destaques,
  mudanças perceptíveis, checklist de publicação, pós-deploy e limitações.
- **Publicado nesta rodada:** tag `v0.1.0` e GitHub Release, por autorização
  explícita do responsável, depois do merge das PRs #181 e #182. **Não** houve
  deploy manual, alteração de Netlify/Supabase, secrets ou permissões, e as
  migrations 26/27 continuam **não aplicadas** — até aplicá-las o rate limiting
  fica inativo (fail-open, com log).

### 11.6 Próximo passo recomendado

1. Revisar e integrar a PR #181; em seguida esta PR (conflito apenas na
   numeração da seção 10/11 deste documento).
2. Aplicar as migrations `20261129000000` e `20261129000100` em **staging** e
   rodar o roteiro de `docs/TESTE-REAL-PRODUCAO.md`.
3. Responder D1 (backend E2E) para habilitar G7; em paralelo, executar G8 em
   máquina com Chrome e registrar números reais.
4. Escolher provedor de uptime/alertas (G11) e, se desejado, proteção de borda
   contra abuso (G2).
5. Decidir D12 (proteção da `main`) e publicar (ou não) uma GitHub Release —
   pergunta obrigatória do `AGENTS.md`.



## Adendo de estado — reconciliação Supabase STAGING (2026-12-04)

- **STAGING / migrations 1–4:** aplicadas em nível estrutural; migration 4 tem timestamp/nome remoto diferente do arquivo, mas SQL correspondente.
- **Histórico de hardening:** bloqueado. Existe entrada remota `20261116030651 / 20261116030700_harden_security_definer_grants` sem arquivo atual; o arquivo atual `20261123133000...` contém SQL diferente.
- **Migration 5 (autorização de replay):** não aplicada; a função remota ainda permite replay sem validar evento/proprietário.
- **Migrations 26–29:** não aplicadas; tabelas/RPCs sociais e rate limit ausentes, Storage sem buckets.
- **Validação local:** bloqueada por falha DNS ao clonar GitHub; `npm ci`, hashes e `test:db` não executados.
- **Decisão:** NO-GO; nenhuma migration aplicada e nenhuma alteração em produção.

Relatório completo: [AUDITORIA-STAGING-RECONCILIACAO-2026-12-04.md](AUDITORIA-STAGING-RECONCILIACAO-2026-12-04.md).


## Correção crítica de ambiente — 2026-12-04

O responsável informou que a ref Supabase `peornypgltuueubmsucm` (`sa-east-1`) é provavelmente o projeto de **PRODUÇÃO**; por segurança, deve ser tratada como produção até confirmação explícita em contrário. Registros anteriores que a chamavam de STAGING estavam incorretos. Todos os agentes devem tratar essa ref como produção e não executar migrations, SQL de escrita, testes persistentes ou alterações nela sem autorização explícita e específica. Um projeto staging separado não está identificado/confirmado. Fonte canônica: `docs/AMBIENTES-SUPABASE.md`.

A auditoria read-only de 04/12 foi realizada em PRODUÇÃO (consultas de histórico e metadados/schema); não houve escrita nem aplicação de migrations. O parecer continua NO-GO para migrations 26–29. Consulte `docs/AUDITORIA-PRODUCAO-RECONCILIACAO-2026-12-04.md`.
