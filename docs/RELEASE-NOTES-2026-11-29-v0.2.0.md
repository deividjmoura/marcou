# Notas de release — v0.2.0 (29/11/2026)

> **Status: publicada como `v0.2.0`**, por autorização explícita do responsável,
> após o merge da PR #190 (commit `52db870`, CI `quality` verde).
>
> **O que esta release NÃO faz:** não aplica migration, não liga a rede social ao
> público e não grava nada em nome de ninguém. O Marcou Social entra como
> **experiência navegável com conteúdo demonstrativo gated**; a persistência real
> depende de schema aprovado (`docs/PROPOSTA-SCHEMA-SOCIAL.md`).
>
> Versão anterior: `v0.1.0` (`04abb6b`). Próxima release sugerida: `v0.3.0`, com
> schema social + Storage + moderação, ou com o fechamento de staging/E2E.

---

## Marcou v0.2.0 — a rede social ganha tela

Esta release transforma o roadmap social em produto navegável: feed, perfil
público, detalhe da publicação e compositor com prévia. Tudo com identidade
Marcou, mobile-first, e sem simular persistência.

### 1. Destaques

**Experiência**

- **Feed** em `/social` com filtros *Para você* (editorial) e *Recentes*
  (cronológico), trilho de categorias e paginação por cursor estável — cursor
  desconhecido volta ao topo em vez de dar erro.
- **Card reutilizável** para os seis tipos do contrato (`result`,
  `before_after`, `portfolio`, `product`, `news`, `tip`), com mídia vertical,
  quadrada e horizontal exibida **inteira** (`object-fit: contain`), sem corte e
  sem salto de layout.
- **Perfil público** em `/social/p/[slug]`: capa, avatar, nome, frase,
  especialidade, localização, serviços, publicações, portfólio e indicadores
  derivados do próprio conteúdo (sem número inventado).
- **Detalhe** em `/social/post/[id]` com serviço, autor, agendar, compartilhar e
  publicações relacionadas.
- **Compositor** em `/social/novo`: mídia, legenda, tipo, serviço/produto,
  prévia ao vivo e aviso explícito de que nada é enviado ao servidor.

**Interações reais × demonstração**

- **Reais:** navegação e query string, filtros, links para perfil e para o
  agendamento real (`/p/<slug>`), compartilhamento via Web Share com fallback de
  cópia (quatro desfechos anunciados em `aria-live`), metadados e `noindex`.
- **Demonstração rotulada:** leitura de fixture, curtida local ("não é salvo"),
  seleção de mídia de exemplo e publicação simulada. A faixa "Demonstração"
  aparece em todas as telas.

**Segurança da demo**

- Gate **fail-closed**: `MARCOU_DEMO_FEED_ENABLED=true` + `CONTEXT=deploy-preview`
  e `PULL_REQUEST=true`; modo local exige `MARCOU_DEMO_FEED_LOCAL`.
- Fixture lida do disco em tempo de execução — **nenhum identificador `demo_*`
  aparece em `.next/static` nem em `.next/server`** (verificado por varredura).
- Mídia demo servida por rota própria, com nome validado por regex, `nosniff` e
  **404 quando o gate está fechado**.
- Sem telefone, sem preço, sem marca d'água e sem dado de cliente no conteúdo
  demonstrativo (o campo de preço foi removido do fixture).
- Nenhuma chamada ao Supabase, nenhuma migration, nenhum upload real.

### 2. Mudanças que o visitante percebe

| Situação | Antes | Agora |
| --- | --- | --- |
| `/social` | 404 | Feed com filtros, categorias e destaque editorial |
| Publicação | — | Página própria com serviço e CTA de agendamento |
| Perfil de profissional | Só `/p/<slug>` (agendamento) | Perfil social com portfólio + link para agendar |
| Compartilhar | — | Web Share com fallback e feedback de sucesso/cancelamento |
| Produção sem flags | — | Estado "EM PREPARAÇÃO", sem conteúdo fictício e com `noindex` |

### 3. Qualidade medida nesta release

| Gate | Resultado |
| --- | --- |
| `npm run typecheck` | 0 erros |
| `npm run lint` | 0 erros, 8 avisos pré-existentes (`no-img-element`) |
| `npm run test` | **65 arquivos / 566 testes** (antes: 57/513) |
| `npm run test:coverage` | 57,03 statements · 46,42 branches · 52,65 functions · 59,46 lines (pisos 55/45/52/58) |
| `npm run build` | sucesso (`/social/**` dinâmico) |
| `npm run audit` | 0 falhas, 0 avisos |
| CI da `main` | `quality` verde no run `46280136928` (commit `52db870`) |
| Deploy Preview da PR | `netlify/marcoou/deploy-preview` pass |
| `npm run test:db` | não executado (nenhuma migration nesta release) |

### 4. Riscos conhecidos e o que continua pendente

1. **Sem persistência social.** Publicar, curtir e comentar continuam fora até o
   schema ser aprovado. A proposta (`docs/PROPOSTA-SCHEMA-SOCIAL.md`) lista as
   seis decisões do responsável antes de virar migration.
2. **Sem Storage.** Upload de mídia exige bucket privado, validação por
   assinatura e URL assinada.
3. **Sem moderação/denúncia.** O feed não tem "denunciar" porque não há destino.
4. **Deploy Preview sem a flag** mostra "EM PREPARAÇÃO" — comportamento correto,
   mas menos útil para revisão visual. Ligar exige configurar
   `MARCOU_DEMO_FEED_ENABLED` na Netlify (não feito nesta release).
5. **Sem screenshots automatizados** e sem Lighthouse: o ambiente de
   desenvolvimento da rodada não tinha Chromium; ficam na fila de pendências.
6. **Migrations 26–28 continuam não aplicadas** em staging/produção (herdado da
   v0.1.0). Nada nesta release muda esse estado.

### 5. Fora de escopo (deliberadamente)

- Aba *Seguindo* (não existe grafo — #92).
- Curtidas e comentários persistidos (#93).
- Notificações sociais (#13/#26).
- Qualquer alteração de Netlify, secrets, OAuth ou SMTP.
