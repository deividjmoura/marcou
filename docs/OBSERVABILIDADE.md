# Observabilidade, monitoramento e alertas (G11 / D9)

> **Status:** parcial e deliberado. A camada de **código** está implementada e
> testada (logs estruturados, saúde, eventos de rate limiting, retenção).
> A camada **externa** (uptime, APM, alertas, plantão) depende de decisão e
> provisionamento do responsável — nenhum serviço foi contratado, configurado
> ou alterado por este trabalho.

## 1. O que já existe no repositório

| Sinal | Implementação | Validação |
| --- | --- | --- |
| Saúde rasa | `GET /api/health` → `{status, version, commit}`, `private, no-store` | `src/app/api/health/route.test.ts` |
| Saúde profunda | `GET /api/health?deep=1` com `Authorization: Bearer $HEALTH_CHECK_SECRET`, consulta somente-leitura em `legal_documents`, HTTP 503 quando o banco falha | idem |
| Versão/commit do build | `COMMIT_REF`/`GITHUB_SHA`/`VERCEL_GIT_COMMIT_SHA` sanitizados (somente hex) | idem |
| Log estruturado | `src/server/log.ts`: uma linha JSON por evento, campos allowlisted, redação de chaves sensíveis, erros resumidos em `{errorName, digest}` | `src/server/log.test.ts` |
| Eventos de rate limiting | `rate_limit_blocked`, `rate_limit_unavailable`, `rate_limit_prune_failed` | `src/server/rate-limit.test.ts`, `src/app/api/cron/route.test.ts` |
| Job interno | `GET /api/cron` (Bearer `CRON_SECRET`): lembretes + poda de janelas de rate limiting, resposta sem dados sensíveis | `src/app/api/cron/route.test.ts` |
| Cabeçalhos/cache | política central em `src/lib/cache-policy.ts` e `src/proxy.ts` | testes existentes |
| Erros de rota | PR #181 adiciona `error.tsx`/`global-error.tsx` logando apenas o `digest` | PR #181 |
| CI | `.github/workflows/ci.yml` (`quality`) e `booking-expiration.yml` (desligado por padrão) | GitHub Actions |
| Checks de deploy | Netlify: `Header rules`, `Redirect rules`, `Pages changed` | Netlify |

### 1.1 Contrato dos logs

```json
{"ts":"2026-11-29T13:00:00.000Z","level":"warn","event":"rate_limit_blocked","bucket":"auth.login","limit":10,"windowSeconds":300,"retryAfterSeconds":42}
```

Regras inegociáveis do módulo:

- **Nunca** registrar e-mail, telefone, IP, token, senha, cookie, `subject_hash`
  ou mensagem bruta de erro (as chaves são redigidas; erros viram
  `errorName`/`digest`).
- `event` é um identificador estável — agregue por ele, não por texto livre.
- Strings longas são truncadas em 200 caracteres.

Eventos atuais: `rate_limit_blocked`, `rate_limit_unavailable`,
`rate_limit_prune_failed`, `cron_reminders_failed`, `cron_job_failed`.

## 2. O que **não** existe (depende do responsável — D9)

1. **Uptime externo** batendo em `/api/health` a cada 1–5 min (UptimeRobot,
   Better Stack, Healthchecks.io, Pingdom…).
2. **Alertas** por e-mail/Slack/WhatsApp quando a saúde degrada, o cron falha ou
   a taxa de 5xx sobe.
3. **APM/tracing** (Sentry, OpenTelemetry, Datadog) para exceções e latência.
4. **Dashboards** versionados e retenção de logs além do plano da Netlify.
5. **Plantão/on-call** e política de resposta.

Nada disso pode ser provisionado sem autorização expressa: envolve conta
externa, secrets e possível custo mensal.

## 3. Recomendação de alertas (pronta para ativar)

| # | Sinal | Condição sugerida | Ação imediata |
| --- | --- | --- | --- |
| A1 | `/api/health` (raso) | 2 falhas consecutivas (ou indisponível por 3 min) | Verificar deploy/Netlify e DNS |
| A2 | `/api/health?deep=1` | HTTP 503 por 2 execuções seguidas | Verificar Supabase (status, cota, pausa do projeto) |
| A3 | Erros 5xx | > 1% das requisições em 5 min | Triagem por `event` nos logs |
| A4 | Cron interno | Sem sucesso em 2 janelas esperadas (ex.: 2 h) | Conferir workflow/scheduler e `CRON_SECRET` |
| A5 | `rate_limit_blocked` | Salto > 10× a média de 24 h | Possível ataque de força bruta; avaliar bloqueio de borda |
| A6 | `rate_limit_unavailable` | Qualquer ocorrência por 10 min | Rate limiting está fail-open: restaurar banco/credencial |
| A7 | Fila de e-mail `dead` | `select count(*) from public.email_delivery_queue where status = 'dead'` > 0 | Investigar provedor (quando ativado) |
| A8 | Outbox do Calendar | `calendar_sync_outbox` com `attempts` alto e idade > 15 min | Ver worker e fencing |

Consultas de apoio (executar no projeto **de staging** enquanto produção não for
autorizada):

```sql
-- A6: buckets de rate limiting recentes (não guarda PII em claro)
select bucket, count(*) as janelas, sum(hits) as tentativas
  from public.rate_limit_buckets
 where window_start > now() - interval '1 hour'
 group by bucket order by tentativas desc;

-- A7: fila de e-mail em estado terminal
select status, count(*) from public.email_delivery_queue group by status;
```

## 4. Runbook de triagem

1. **É global ou pontual?** Confirme `/api/health` antes de qualquer ação.
2. **Degradação de banco (A2):** verifique o status do projeto Supabase e as
   cotas; não rode migrations destrutivas nem altere políticas durante o
   incidente.
3. **Falha de deploy:** compare o `commit` retornado por `/api/health` com o SHA
   esperado da `main`/preview.
4. **Abuso (A5):** confirme nos logs o bucket afetado; o contador é por
   `bucket + hash do sujeito`, sem identificar pessoas. Se o volume continuar,
   a mitigação correta é na borda (Netlify/Cloudflare) — depende de autorização.
5. **Rate limiting fora do ar (A6):** ele é fail-open por decisão de
   disponibilidade; restaure a causa e registre o intervalo em que o limite não
   valeu.
6. **Registre** o incidente com horário UTC, evento(s), impacto e ação.

## 5. Privacidade (LGPD)

- Logs e contadores não guardam PII; o sujeito é um HMAC-SHA256 hex.
- O hash é keyed (`RATE_LIMIT_HASH_SECRET` ou, na ausência, a service-role key,
  que nunca sai do servidor) — não é reversível por enumeração simples.
- Retenção de janelas de rate limiting: 24 h (`prune_rate_limit_buckets`).
- Não logar `Authorization`, cookies ou payloads de formulário; o módulo
  `src/server/log.ts` redige essas chaves se forem passadas por engano.

## 6. Definition of Done para fechar G11

- [x] Log estruturado com redação e testes.
- [x] Eventos operacionais nos pontos sensíveis implementados nesta rodada.
- [x] Saúde rasa/profunda com testes (já existia; mantida).
- [x] Retenção automática de contadores (cron interno).
- [ ] **Responsável:** escolher e provisionar uptime + alertas (A1–A6).
- [ ] **Responsável:** decidir APM/tracing e política de retenção de logs.
- [ ] Documentar o canal de alerta e o responsável de plantão.
