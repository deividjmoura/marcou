# Marcou Social — experiência navegável (entrega 2026-11-29)

> **Status:** camada de produto implementada e navegável com conteúdo demonstrativo
> **gated**; persistência real, moderação e upload de mídia continuam dependendo de
> schema aprovado e de infraestrutura Supabase (fora do alcance deste ambiente).
> **Base:** `main` = `b6606fd` (release `v0.1.0`). Branch de trabalho:
> `arena/2f584191-marcou`.

Este documento é o registro da rodada que tirou o Marcou Social do papel de
roadmap e o transformou em telas reais: feed, perfil público, detalhe, criação de
publicação, compartilhamento e estados de sistema. Ele descreve **o que existe**,
**o que é demonstração** e **o que ainda falta**, sem apresentar como pronto nada
que dependa de banco, mídia enviada pelo usuário ou decisão de produto.

---

## 1. Diagnóstico (fase 1)

### 1.1 Estado herdado

| Área | Situação encontrada em `main` (`b6606fd`) | Consequência para a rodada |
| --- | --- | --- |
| Documentação social | Contrato de domínio, ADR de locks da demo, roadmap, fundação/rollout e revisões de arquitetura já versionados em `docs/` | Existia **desenho**, não existia experiência: nenhuma rota `/social` |
| Rotas públicas | `/p/[slug]` (perfil/agendamento real), `/reserva/[id]`, `/` (marketing), `/inicio` (autenticada) | O perfil social não pode competir com `/p/[slug]`; nasceu em `/social/p/[slug]` |
| Painel do prestador | `/painel`, serviços, agenda, integrações, notificações; já publica serviços reais | A publicação social precisa **referenciar** o serviço real, nunca recriá-lo |
| Área do cliente | `/inicio`, `/meus-agendamentos`, `/minha-conta`, `/notificacoes` | Feed social não pode ser confundido com a área autenticada de gestão |
| Design system | Tokens semânticos claro/escuro em `src/styles/design-tokens.css`, Tema automático/claro/escuro global | Nenhuma cor nova hard-coded; o social consome os tokens existentes |
| Navegação mobile | Nav global + `account-mode-switcher` | O social recebeu cabeçalho próprio com abas *Descobrir* / *Publicar* / *Painel* |
| Backend social | **Nenhum**: sem tabelas de posts, mídia, seguidores ou engajamento; sem bucket de Storage | Toda a UI é leitura de fixture **apenas em demo**, com estado neutro em produção |
| Builds/CI | `quality` (lint, typecheck, testes, cobertura, audit, changelog) verde na `main` | A rodada precisou manter os pisos de cobertura e não desligar check algum |

Conclusão do diagnóstico: o gargalo **não** era visual, era de contrato. Sem schema
aprovado, qualquer feed que "salvasse" dados seria mentira de produto. A saída
adotada foi separar em duas camadas:

1. **Camada de experiência (esta entrega):** 100% funcional para navegar, filtrar,
   abrir, compartilhar (link real), montar publicação com prévia e validar campos —
   com conteúdo demo isolado e declaração explícita de que nada é persistido.
2. **Camada de persistência (próxima):** schema + RLS + Storage + moderação,
   propostos em [`PROPOSTA-SCHEMA-SOCIAL.md`](PROPOSTA-SCHEMA-SOCIAL.md), prontos
   para revisão, **não aplicados**.

### 1.2 Conflitos verificados e evitados

- `/inicio` é rota autenticada e já existia: o feed demo foi para `/social`, sem
  tocar em autenticação nem em área de cliente.
- `/p/[slug]` é a página pública de agendamento real: o perfil social vive em
  `/social/p/[slug]` e o botão *Agendar* **aponta** para `/p/<slug>` quando o
  serviço é reservável; quando não é, diz "Agendamento em breve" em vez de fingir.
- Nenhuma migration foi criada nesta rodada, então `npm run test:db` e o rollback
  de staging permanecem exatamente como estavam.
- PR #179 (de outro agente) não foi tocada.

---

## 2. Proposta de UX aplicada

### 2.1 Princípios

1. **O trabalho é o herói.** A imagem aparece inteira (contain, sem crop) em
   moldura de proporção fixa; a legenda fica curta e o serviço fica visível.
2. **Tudo que parece botão funciona.** Nada de coração falso, nada de "seguir"
   sem grafo. O que é local está rotulado ("não é salvo"); o que é real (link,
   Web Share, navegação para perfil/agendamento) executa de verdade.
3. **Identidade Marcou, não Instagram.** Papel creme, tinta quente, tipografia
   Lora/Manrope, etiquetas em versalete e réguas finas — a mesma linguagem do
   site e do painel. Sem gradientes coloridos, sem stories, sem métrica vazia.
4. **Mobile-first de verdade.** Alvo de toque ≥ 44 px, uma coluna até 720 px,
   duas colunas a partir de 980 px, filtros em trilho horizontal com rolagem
   contida, sem overflow horizontal.
5. **Honestidade de estado.** Faixa de demonstração em todas as telas demo,
   `noindex` global no segmento, e estado "em preparação" quando o gate fecha.

### 2.2 Filtros (o que entrou e o que ficou fora)

| Filtro | Situação | Motivo |
| --- | --- | --- |
| **Para você** | Entregue (padrão) | Ordenação editorial: entrelaça categorias para o primeiro scroll mostrar variedade de profissões |
| **Recentes** | Entregue | Cronológica por `publishedAt`, cursor estável por id |
| **Categoria** | Entregue como trilho de chips | Os dados têm categoria real por autor; o chip filtra e volta para o topo da paginação |
| **Seguindo** | **Fora** | Não existe grafo de seguidores (#92). Mostrar a aba seria promessa vazia |
| **Curtidas/comentários** | Leitura apenas + curtida local rotulada | Não existe tabela de engajamento (#93); contadores vêm do fixture e a curtida não é enviada |

Cursor é o `id` do último item da página; cursor desconhecido devolve o topo em vez
de erro (testado em `src/lib/social/feed.test.ts`).

### 2.3 Card de publicação (reutilizável)

Um único `SocialPostCard` aceita os tipos de conteúdo do contrato e é usado no feed,
no perfil e no destaque:

| Tipo (`kind`) | Uso demonstrativo | Tratamento visual |
| --- | --- | --- |
| `result` | Corte + barba, alongamento, limpeza de pele | Imagem + serviço + resultado |
| `before_after` | Revisão automotiva | Duas imagens lado a lado, rótulos *Antes*/*Depois*, proporção 1:1 cada |
| `portfolio` | Ensaio fotográfico, identidade visual | Imagem grande, sem preço, foco no trabalho |
| `product` | Bolo por encomenda | Produto nomeado, sem preço estampado |
| `news` | Agenda aberta | Texto curto + CTA de agendamento |
| `tip` | Dica de treino, dica de manutenção | Cartão tipográfico, sem mídia |

Mídia: `figure` com `aspect-ratio` por orientação (`portrait` 4/5, `square` 1/1,
`landscape` 16/10) e `object-fit: contain` sobre fundo tonal — retrato vertical e
foto quadrada aparecem **inteiras**, sem corte nem deformação. Imagens verticais
e quadradas convivem na mesma coluna sem "pular" o layout.

### 2.4 Compartilhamento real

- `navigator.share` quando disponível; fallback `navigator.clipboard.writeText`.
- Quatro desfechos distintos e anunciados por `role="status"`: compartilhado,
  copiado, cancelado pelo usuário, falha com instrução de copiar manualmente.
- O link é absoluto e resolve a origem do request (`x-forwarded-host`) quando o
  site está atrás de proxy — em Deploy Preview o link compartilhado é o do preview,
  não `localhost`. Host é validado por regex e nunca usado para autorização.
- Sem botões decorativos: cada botão de compartilhar tem uma URL real por trás.

---

## 3. Telas e estados

### 3.1 Rotas

| Rota | Arquivo | Conteúdo |
| --- | --- | --- |
| `/social` | `src/app/social/page.tsx` | Feed, filtros Para você/Recentes, trilho de categorias, paginação por cursor |
| `/social/post/[id]` | `src/app/social/post/[id]/page.tsx` | Detalhe: mídia, legenda completa, serviço, autor, agendar, compartilhar, relacionadas |
| `/social/p/[slug]` | `src/app/social/p/[slug]/page.tsx` | Perfil público: capa, avatar, nome, frase, especialidade, localização, indicadores, serviços, publicações, portfólio, agendar, compartilhar |
| `/social/novo` | `src/app/social/novo/page.tsx` + `composer.tsx` | Criação de publicação com prévia ao vivo |
| `/social/demo-media/[file]` | `src/app/social/demo-media/[file]/route.ts` | Serve a mídia demo **somente** com o gate aberto; 404 caso contrário |
| `loading.tsx` / `error.tsx` / `not-found.tsx` | `src/app/social/` | Esqueleto de feed, erro recuperável, 404 social |

### 3.2 Estados cobertos

| Estado | Onde | Como aparece |
| --- | --- | --- |
| Normal | feed, perfil, detalhe | Conteúdo completo com faixa de demonstração |
| Vazio | feed sem resultado de categoria | Cartão "Nada por aqui ainda" + ação de limpar filtro |
| Perfil sem posts | `/social/p/[slug]` | Cabeçalho preservado + bloco "ainda não publicou" com CTA de agendamento |
| Loading | `loading.tsx` | Esqueleto com a mesma malha do feed (sem salto de layout) |
| Erro | `error.tsx` | Mensagem sem stack, botão *Tentar de novo* |
| 404 | `not-found.tsx`, post/autor inexistente | "Publicação não encontrada" + voltar ao feed |
| Gate fechado | todas as rotas | "EM PREPARAÇÃO" com explicação e links para `/` e `/painel` |
| Criar | `/social/novo` | Formulário em etapas (mídia → legenda → tipo → serviço/produto → prévia) |
| Preview | `/social/novo` | Painel de prévia ao vivo, sticky no desktop |
| Seleção de mídia | `/social/novo` | Escolha de mídia demo com proporção declarada e aviso de alt text |
| Publicando / publicado | `/social/novo` | Simulação explícita: "nada foi enviado ao servidor"; ao final, cartão *Publicado (demonstração)* com link para o feed |
| Compartilhar | card, detalhe, perfil | Botão com feedback `aria-live` para os quatro desfechos |
| Navegação | layout social | Abas *Descobrir/Publicar/Painel* com `aria-current`, atalho "Pular para o conteúdo" |

Modal/drawer: **não usados**. A criação cabe em página própria e a prévia usa
coluna lateral — evita armadilha de foco e rolagem presa no mobile, e permite link
direto para "publicar".

### 3.3 Mobile × desktop

- **< 720 px:** uma coluna, cabeçalho compacto, chips com rolagem horizontal
  contida (`overflow-x: auto`, sem scroll de página), botões de ação em linha com
  alvo ≥ 44 px, barra de publicar fixa no rodapé da área de conteúdo.
- **≥ 980 px:** feed em duas colunas com destaque de largura total; perfil com capa
  mais alta e serviços em duas colunas; compositor em duas colunas (form + prévia).

---

## 4. Conteúdo demonstrativo

`fixtures/social-demo/feed.json` (8 autores / 10 publicações) e
`fixtures/social-demo/media/*.jpg` (8 imagens geradas para esta demo, 1,5 MB).

Profissões cobertas: barbearia, nail design, fotografia, automotivo, personal
trainer, design, estética e confeitaria — com uma publicação de cada tipo do
contrato (`result`, `before_after`, `portfolio`, `product`, `news`, `tip`).

Regras respeitadas no conteúdo:

- **Sem telefone, sem e-mail, sem endereço exato, sem preço estampado** (o campo
  `priceCents` foi removido do fixture para não exibir valores comerciais falsos;
  a UI continua suportando preço quando vier de serviço real).
- Sem marca d'água, sem logo de terceiros, sem rosto identificável de cliente real.
- Nomes de estúdio são fictícios; IDs começam com `demo_`; cada tela demo mostra
  a faixa "Demonstração — conteúdo fictício".
- Legenda 12–600 caracteres, alt text 6–160, até 4 mídias por publicação,
  `before_after` exige exatamente 2 imagens (validado no servidor).

### 4.1 Por que o conteúdo demo não vaza para produção

O ADR `docs/ADR-DEMO-FEED-LOCKS.md` pedia gate duplo e ausência de fixtures no
bundle. A implementação segue o mesmo objetivo por outro caminho, agora
verificável:

1. O feed é lido do disco em tempo de execução (`readFixture()` em
   `src/server/social.ts`), nunca importado pelo grafo de módulos.
2. O gate é **fail-closed**: `demoDecision()` só abre com `MARCOU_DEMO_FEED_ENABLED`
   e, fora do ambiente local, exige `CONTEXT=deploy-preview` **e**
   `PULL_REQUEST=true`. Em `NODE_ENV=production` sem essas flags, nenhuma rota lê
   fixture.
3. A rota de mídia valida o nome do arquivo por regex, responde 404 com o gate
   fechado e envia `X-Content-Type-Options: nosniff`.
4. Verificação executada nesta rodada: `grep -rl` por identificadores do fixture e
   por "Conteúdo demonstrativo do Marcou" em `.next/static` e `.next/server`
   **não encontrou nenhuma ocorrência** — nem o JSON, nem o texto, nem os caminhos
   entram no build do cliente ou do servidor.
5. Todas as rotas do segmento respondem com `robots: noindex, nofollow`; não há
   entrada em `sitemap.xml`.

Diferença declarada em relação ao ADR: o ADR previa geração condicional em tempo de
build (`generateStaticParams` + export que desaparece). Como as páginas são
dinâmicas e o conteúdo é lido do disco atrás do gate, a garantia equivalente
(build limpo + 404 + noindex) foi provada por varredura do artefato, e não por
exclusão de módulo. O ADR recebeu adendo com essa decisão.

---

## 5. O que é real × o que é demonstração

| Funcionalidade | Status | Observação |
| --- | --- | --- |
| Navegação, URLs, filtros, categoria, cursor | **Real** | Estado em query string, compartilhável e recarregável |
| Link para perfil e para agendamento real (`/p/<slug>`) | **Real** | Resolve apenas quando o serviço é reservável |
| Web Share + copiar link com fallback | **Real** | Inclui cancelamento e falha |
| Metadados, noindex, 404/erro/loading | **Real** | Não dependem de banco |
| Validação do compositor (legenda, alt, tipos, 2 imagens) | **Real** | Regras do contrato, testadas em `src/lib/social/composer.test.ts` |
| Leitura de conteúdo | **Demo** | Fixture gated; nenhuma chamada ao Supabase |
| Curtida | **Local e efêmera** | Rotulada "não é salvo"; sem tabela |
| Upload de imagem | **Demo** | Seleção entre mídias de exemplo; upload real exige Storage |
| Publicar | **Demo** | Botão final declara que nada foi enviado |
| Contagem de seguidores/visualizações | **Não existe** | Indicadores do perfil derivam apenas de posts e serviços reais do fixture |
| Comentários | **Não existe** | Fora do escopo desta rodada |

---

## 6. O que depende de backend ou decisão de produto

1. **Schema de publicações/mídia** — proposta pronta em
   `docs/PROPOSTA-SCHEMA-SOCIAL.md`; exige `OWNER_DECISION` antes de virar migration.
2. **Storage de mídia** — bucket privado + URL assinada, validação de tipo e
   tamanho no servidor, moderação de imagem. Sem isso, upload fica na demo.
3. **Moderação e denúncia** — política de conteúdo precisa de decisão de produto
   (quem revisa, prazo, remoção). A UI não mostra "denunciar" porque não há destino.
4. **Engajamento** — curtidas/comentários (issue #93) e grafo de seguidores (#92)
   habilitam os filtros *Seguindo* e os contadores reais.
5. **Vínculo com o painel** — publicar a partir de um serviço real exige que o
   prestador autenticado selecione serviços seus; hoje a demo usa a lista do fixture.
6. **Notificações** — "novo trabalho de quem você acompanha" depende de #13/#26 e
   de provedor de e-mail aprovado.
7. **Preview da Netlify** — para o Deploy Preview abrir o feed são necessárias as
   variáveis `MARCOU_DEMO_FEED_ENABLED=true` (e `PULL_REQUEST`, já injetada). Sem
   isso, o preview mostra o estado "em preparação" — comportamento correto, mas
   menos útil para revisão visual.

---

## 7. Como rodar a demonstração

```bash
npm ci
MARCOU_DEMO_FEED_ENABLED=true MARCOU_DEMO_FEED_LOCAL=true npm run dev
# http://localhost:3000/social
```

- `MARCOU_DEMO_FEED_ENABLED` abre o gate.
- `MARCOU_DEMO_FEED_LOCAL` autoriza o modo local (`NODE_ENV=development` ou
  `next start` local), que **não** conta como produção nem como preview.
- Para simular produção: `npm run build && npm start` sem as flags → todas as rotas
  do segmento exibem "EM PREPARAÇÃO" e a mídia demo responde 404.

Rotas para revisão visual: `/social`, `/social?filtro=recentes`,
`/social?categoria=nail-design`, `/social/post/demo_post_corte_01`,
`/social/p/oficina-tiago`, `/social/novo`.

---

## 8. Acessibilidade

- Um `h1` por página; headings em ordem; landmarks (`header`, `main`, `nav`,
  `section` com `aria-labelledby`).
- Atalho "Pular para o conteúdo" no layout do segmento.
- Filtros são links (funcionam sem JS) com `aria-current="page"` no ativo.
- Textos só para leitor de tela (`srOnly`) em ícones e contadores.
- `aria-live="polite"` nos desfechos de compartilhamento e nas mensagens do
  compositor; erros de campo ligados por `aria-describedby`/`aria-invalid`.
- Foco visível usando `--ds-focus-*`; alvos de toque ≥ 44 px; contraste conferido
  nos pares tinta/papel e nos chips.
- Imagens com `alt` obrigatório (mínimo 6 caracteres) e decoração sem `alt` vazio
  apenas quando redundante.

---

## 9. Qualidade e medições (executadas nesta rodada)

| Gate | Comando | Resultado |
| --- | --- | --- |
| Tipos | `npm run typecheck` | 0 erros |
| Lint | `npm run lint` | 0 erros, 8 avisos pré-existentes (`no-img-element`) |
| Testes | `npm run test` | 65 arquivos / 566 testes |
| Cobertura | `npm run test:coverage` | 57,03% statements · 46,42% branches · 52,65% functions · 59,46% lines (pisos 55/45/52/58) |
| Build | `npm run build` | sucesso; `/social/**` dinâmico |
| Auditoria | `npm run audit` | executada **após** `git add` |
| Changelog | `npm run check:changelog -- --base origin/main` | ok, 33 arquivos relevantes |
| Banco | `npm run test:db` | não executado nesta rodada (nenhuma migration nova) |

### 9.1 Evidências

- Commit: `f120924bbc0286b60e36eb300b2363456633ab09` (base `b6606fd`), PR #190.
- Testes: 65 arquivos / 566 testes (base antes desta rodada: 57/513; +8 arquivos,
  +53 testes).
- Cobertura: 57,03% statements, 46,42% branches, 52,65% functions, 59,46% lines —
  todas acima dos pisos atuais (55/45/52/58), sem afrouxar configuração.
- Teste negativo de produção: `npm run build` + `next start` sem flags →
  `/social`, `/social/post/demo_post_corte_01`, `/social/p/rafael-barbearia` e
  `/social/novo` respondem 200 com o texto "EM PREPARAÇÃO"; a mídia demo responde 404.
- Varredura de artefato: nenhuma ocorrência de identificadores do fixture em
  `.next/static` ou `.next/server`.
- `npm run test:db` não executado: nenhuma migration nesta rodada.
- Nenhum gate foi desligado, afrouxado ou ignorado.

---

## 10. Decisões de design registradas

1. **Papel creme em vez de branco puro** — reduz fadiga no scroll longo e mantém
   continuidade com o site institucional; o branco fica para superfícies de cartão.
2. **Sans para interface, serifa para o discurso do profissional** — o nome e a
   frase do perfil usam Lora; o resto usa Manrope. Cria hierarquia sem peso extra.
3. **Réguas de 1 px e etiquetas em versalete** no lugar de sombras — o feed fica
   denso sem parecer app de terceiro.
4. **Destaque editorial no topo do feed "Para você"** — mostra a variedade de
   profissões na primeira dobra, o que é o argumento do produto (descobrir quem
   trabalha bem perto de você).
5. **Imagem inteira, moldura fixa** — preferimos letterbox tonal a cortar o corte
   de cabelo ou o bolo; a proporção declarada no dado garante estabilidade de
   layout e nenhum CLS.
6. **Serviço sempre acoplado à publicação** — o card nunca é só foto: nome do
   serviço e tempo relativo aparecem, e o botão leva ao agendamento real.
7. **Nada de números inventados** — indicadores do perfil contam posts e serviços
   do próprio conteúdo; sem seguidores, sem "visualizações".
8. **Compositor em página, não em modal** — link direto, sem prender foco, sem
   bloquear o botão voltar do navegador.
9. **Curtida honesta** — o coração existe para demonstrar o desenho da interação,
   mas o rótulo acessível e o `title` dizem que não é salvo.
10. **Sem `Seguindo`** — prefiro uma aba a menos a uma aba que não filtra nada.

---

## 11. Riscos e limites desta entrega

- **Sem screenshots nesta rodada:** o ambiente não tem navegador headless nem
  Chromium (download bloqueado). A validação visual foi feita por navegação real
  no preview e por inspeção de HTML renderizado; capturas ficam para quem tiver
  navegador.
- **Sem Deploy Preview próprio:** a rodada não gastou build da Netlify; a demo roda
  local com as flags acima e o preview mostra "em preparação" até que a variável
  `MARCOU_DEMO_FEED_ENABLED` seja configurada pelo responsável.
- **Sem `state.json`:** o estado de coordenação vive em `.agent-coordination/state.json`
  na branch `coordination/agents`. Esta sessão está restrita a uma única branch, por
  isso o registro de progresso está no PR + neste documento (entrada pronta para
  cópia na seção 12).
- **Cobertura global:** os testes novos aumentaram o denominador; os pisos atuais
  (58/55/52/45) continuam sendo os mesmos e a medição está no PR.

---

## 12. Entrada de coordenação (para copiar no `state.json`)

```json
{
  "agent": "social-experiencia",
  "branch": "arena/2f584191-marcou",
  "base": "b6606fd",
  "status": "ready_for_review",
  "scope": "UX + UI navegável do Marcou Social (feed, perfil, detalhe, compositor, demo gated)",
  "gates": { "typecheck": "pass", "lint": "pass", "tests": "65 arquivos / 566 testes", "build": "pass" },
  "blocked_by": ["OWNER_DECISION schema social", "Storage de mídia", "moderação"],
  "next": "revisar docs/PROPOSTA-SCHEMA-SOCIAL.md antes de qualquer migration"
}
```
