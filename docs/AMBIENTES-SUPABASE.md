# Ambientes Supabase — fonte de verdade para todos os agentes

Última confirmação do responsável: 05/12/2026.

## Identificação operacional atual

| Ambiente | Projeto Supabase | Região | Situação |
|---|---|---|---|
| **Produção** | `peornypgltuueubmsucm` | `sa-east-1` | **PROJETO OFICIAL DE PRODUÇÃO** |
| **Staging separado** | — | — | **NÃO HAVERÁ nesta operação, por decisão do responsável** |

O responsável confirmou em 05/12/2026 que não haverá ambiente de staging separado para esta reconciliação. Toda preparação e eventual aplicação serão feitas de forma cirúrgica diretamente no projeto oficial de produção `peornypgltuueubmsucm`, com revisão dos resultados e confirmação explícita antes de cada comando remoto. Não criar, procurar, selecionar ou presumir outro projeto como staging.

## Regras obrigatórias para todos os agentes

1. **Nunca tratar `peornypgltuueubmsucm` como staging.** É o Supabase oficial de produção do Marcou.
2. **Nenhuma escrita remota sem aprovação explícita e específica do responsável.** Isso inclui migrations, SQL DDL/DML, seeds, histórico de migrations, tabelas, índices, funções, triggers, policies, grants, buckets, usuários, dados e configurações.
3. Consultas read-only também acessam produção. Só executá-las quando o escopo autorizar e registrar claramente o que foi consultado.
4. Nunca executar testes de integração, smoke tests ou harnesses que escrevam dados contra produção sem autorização específica e plano de dados de teste/limpeza aprovado.
5. Antes de cada etapa remota, apresentar projeto/ref, comando ou SQL exato, efeito esperado, risco e forma de verificação. A aprovação de uma etapa não autoriza automaticamente as seguintes.
6. Não usar service-role de produção em testes locais, CI ou qualquer ambiente não produtivo.
7. A aplicação em produção exige backup/PITR verificado, plano de rollback por migration, janela acompanhada, gates locais verdes e autorização específica posterior. Não prometer zero downtime quando houver DDL com locks ou backfill.
8. Runbooks antigos que exijam staging são históricos e não prevalecem sobre a decisão registrada neste documento para esta operação. O antigo `docs/RUNBOOK-MIGRATIONS-STAGING.md` não autoriza a criação de staging nem a aplicação em produção.

## Auditoria de 04/12/2026

A auditoria read-only anterior na ref `peornypgltuueubmsucm` identificou cinco registros remotos e divergência de histórico, incluindo a entrada legada `20261116030651`, além de ausência de migrations posteriores e de correções na definição remota de `create_booking`. Nenhuma migration foi aplicada durante aquela auditoria. O parecer técnico permanece **NO-GO** até a pré-verificação, recuperação/comparação do SQL histórico e revisão da sequência de migrations.

## Operação de 05/12/2026

A pré-verificação oficial está em `docs/PRODUCAO-PRECHECK-RECONCILIACAO-2026-12-05.sql`; o plano condicionado está em `docs/PLANO-RECONCILIACAO-PRODUCAO-2026-12-05.md`. Ambos são preparação: não autorizam por si só `migration repair`, `db push`, SQL de escrita ou testes persistentes em produção.
