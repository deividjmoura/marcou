# Schema de segurança social — bloquear, silenciar e denunciar (#103)

**Status:** implementado no repositório (`supabase/migrations/20261204150000_social_safety_controls.sql`) e validado em PostgreSQL embutido por `scripts/social-safety-check.mjs`. **Nada foi aplicado em Supabase remoto, staging ou produção.**

Base: engajamento (#90, `20261204100000`) + listas de follow (#92, `20261204130000`), que reservaram `social_follow_allowed` como ponto único de decisão para o bloqueio entrar sem ciclos de dependência. Contrato: [`CONTRATO-DOMINIO-MARCOU-SOCIAL.md`](CONTRATO-DOMINIO-MARCOU-SOCIAL.md) (§4.4 bloqueio, §5 matriz de autorização) e EPIC #78.

---

## 1. Princípios aplicados

1. **Enforcement no servidor** — bloqueio/mute mudam o resultado real de
   `get_public_social_feed` e `social_follow_allowed`; nenhuma superfície
   social depende de esconder algo só na UI.
2. **O ator é sempre `auth.uid()`** — as RPCs de block/mute/report não aceitam
   identidade do cliente; o alvo é o único parâmetro de navegação.
3. **Bloqueio é simétrico para conteúdo; a lista é assimétrica** — quem
   bloqueou enxerga os próprios registros (pode desfazer); o bloqueado não tem
   política nem RPC que revele quem bloqueou (negação por privilégio ou por
   conjunto vazio são equivalentes ao atacante).
4. **Mute é assimétrico, silencioso e reversível** — afeta só o feed do
   muter; não impede follow e não é descobrível pelo mutado.
5. **Denúncia preserva a referência** — `target_id` não tem FK intersetorial
   de propósito: a denúncia sobrevive à remoção do post/comentário/perfil
   (retenção para auditoria; apagar o alvo não apaga o caso).
6. **Idempotência e anti-tempestade** — denúncia aberta duplicada do mesmo
   par (autor, alvo) retorna a existente (índice único parcial
   `social_reports_open_unique`); block/mute são idempotentes em qualquer
   estado e nenhuma chamada cria linhas repetidas.
7. **Projeção mínima** — `get_my_social_reports` devolve só o que o
   denunciante precisa para confirmar (id, tipo do alvo, motivo, status,
   data). A fila completa é leitura exclusiva de `service_role` (#105).

## 2. Tabelas novas (todas com RLS; nenhuma política para `anon`)

| Tabela | Chave | Observações |
| --- | --- | --- |
| `social_blocks` | PK (`blocker_id`, `blocked_id`) | `check` sem auto-bloqueio; índice invertido para lookup simétrico; sem `UPDATE` (desfazer é `DELETE`). |
| `social_mutes` | PK (`muter_id`, `muted_id`) | Mesma forma do bloqueio; escopo apenas do feed do muter. |
| `social_reports` | PK `id` uuid | `target_kind` ∈ profile/post/comment/review/message; `reason` ∈ spam/harassment/inappropriate_content/impersonation/other; `status` ∈ open/in_review/resolved/dismissed; descrição opcional ≤ 1000; índice único parcial de denúncia aberta por (autor, tipo, alvo); índice de fila por (tipo, alvo, status) para a moderação (#105). |

Grants: `revoke all … from public, anon, authenticated` + grants explícitos
(`authenticated`: SELECT/INSERT/DELETE em blocks/mutes, SELECT/INSERT em
reports — denúncia não tem UPDATE/DELETE do autor; `service_role`: ALL).

## 3. RPCs e privilégios de EXECUTE

| Função | Papéis | Contrato |
| --- | --- | --- |
| `social_accounts_blocked(p_a, p_b)` | authenticated (uso interno) | `true` se o par estiver bloqueado em qualquer direção. Ponto único para enforcement em consultas futuras (mensagens #100, chat, avaliações #102). |
| `social_follow_allowed(p_follower, p_provider)` | authenticated | Rederivada: publicado + não é o próprio + **sem bloqueio entre as contas** (qualquer direção). Assinatura e grants idênticos à #92. |
| `get_public_social_feed(cursor, categoria, limite, viewer)` | anon, authenticated | Rederivada com `p_viewer` opcional: espectador autenticado não recebe posts de contas bloqueadas (qualquer direção) ou silenciadas. Anônimo continua vendo tudo — chamadas de 1 a 3 argumentos seguem válidas (defaults). |
| `toggle_social_block(bloqueado)` | authenticated | Idempotente; devolve `{ blocked }`. Rejeita auto-bloqueio e conta inexistente. |
| `set_social_mute(alvo, muted = true)` | authenticated | Explícito (não toggle); idempotente; devolve `{ muted }`. |
| `create_social_report(tipo, alvo, motivo, descrição?)` | authenticated | Valida existência do alvo por tipo; `review`/`message` respondem `alvo indisponível para denúncia` até existirem as tabelas (#102/#100) — sem fingir registro; devolve `{ reportId, status }` (existente quando há denúncia aberta duplicada). |
| `get_my_social_reports(limite)` | authenticated | Confirmação ao denunciante (critério de aceite); apenas denúncias do próprio titular. |

## 4. Enforcement — matriz de efeito

| Superfície | Bloqueado (qualquer direção) | Silenciado (pelo muter) |
| --- | --- | --- |
| Feed (`get_public_social_feed`) | posts do par não aparecem para o espectador | posts do mutado não aparecem para o muter |
| Follow (`toggle_social_follow` via `social_follow_allowed`) | rejeitado nos dois sentidos | segue permitido |
| Lista de seguidores/seguindo | inalterada (efeito é no conteúdo e em novos follows) | inalterada |
| Denúncia | permitida (é justamente o canal para abuso) | permitida |

Follows antigos **não são apagados** pelo bloqueio (sem cascade): o bloqueio
corta a visibilidade e impede novos follows; limpeza de grafo é decisão de
moderação (#105), mantendo a operação reversível.

## 5. Política explícita: reservas entre bloqueados

**Esta migration não altera o motor de reservas nem cancela reservas ativas**
— o escopo da issue veda reescrever o motor sem necessidade comprovada.
Política adotada e documentada:

1. Reservas ativas continuam válidas e transitáveis após bloqueio mútuo;
   nenhuma parte perde o direito contratado já em curso.
2. Superfícies sociais (feed/follow) ficam cortadas imediatamente; o
   descobrimento de novos serviços entre as partes cai com o feed.
3. Abuso dentro da reserva continua tramitando por denúncia (`target_kind`
   se estendendo a `booking` quando o responsável aprovar) e por moderação
   (#105), não por bloqueio automático.
4. Opcional futuro (#99 BOOKING-INTEGRATION): recusar **novas** reservas
   entre pares bloqueados no `create_booking` — exige aceite explícito do
   responsável, pois muda o contrato do motor.

## 6. Privacidade do denunciante

- Nenhuma RPC devolve `reporter_id` a terceiros; `get_my_social_reports`
  filtra por `auth.uid()` na consulta **e** na RLS (defesa em profundidade).
- A fila de moderação lê a tabela direto como `service_role` (bypass RLS);
  quando #105 construir painel, a projeção continua sem expor o denunciante
  ao denunciado.
- O denunciado não tem caminho para enumerar denúncias sobre si: não existe
  RPC de leitura por alvo para clientes.

## 7. Rollback

```sql
drop function if exists
  public.get_my_social_reports(integer),
  public.create_social_report(text, uuid, text, text),
  public.set_social_mute(uuid, boolean),
  public.toggle_social_block(uuid);
drop table if exists public.social_reports;
drop table if exists public.social_mutes;
drop table if exists public.social_blocks;
-- Rederivar social_follow_allowed e get_public_social_feed(uuid, text, integer)
-- conforme 20261204130000_social_follow_lists.sql e 20261129120000_social_posts.sql.
```

Nenhuma tabela existente é alterada; o rollback não toca em dados de posts,
follows ou reservas.

## 8. Validação executada (04/12/2026, nesta rodada)

`scripts/social-safety-check.mjs` (embutido, todas as migrations em ordem):
RLS e grants das 3 tabelas, idempotência de block/mute/report, enforcement
simétrico em `social_follow_allowed` e no feed (4 argumentos), anon sem
efeito, privacidade do bloqueado e do denunciante, fila via `service_role`,
resposta estável para `review`/`message` e limites de descrição. Encadeado em
`npm run test:db` entre `social-engagement-check` e `identity-check`.
`privileges-check` (matriz por objeto/papel) e `rls-isolation-check`
(allowlists de EXECUTE) atualizados e verdes.

## 9. Pendências do responsável

- Aplicar a migration em staging/produção (mesma autorização pendente das
  migrations anteriores — nada é aplicado automaticamente).
- Decidir se `create_booking` passará a recusar pares bloqueados (#99 §5).
- Configurar a fila/triagem quando #105 for entregue; até lá não existe UI de
  moderação e as denúncias ficam apenas registradas.
