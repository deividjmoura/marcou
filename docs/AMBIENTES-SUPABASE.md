# Ambientes Supabase — fonte de verdade para todos os agentes

Última confirmação do responsável: 04/12/2026.

## Identificação operacional atual

| Ambiente | Projeto Supabase | Região | Situação |
|---|---|---|---|
| **Produção** | `peornypgltuueubmsucm` | `sa-east-1` | **INFORMADO PELO RESPONSÁVEL — TRATAR COMO PRODUÇÃO** |
| **Staging** | Não identificado nesta documentação | — | **NÃO CONFIRMADO / NÃO PRESUMIR QUE EXISTA** |

O responsável informou que o projeto `peornypgltuueubmsucm`, anteriormente tratado por engano como STAGING em uma tarefa, é provavelmente o projeto de **produção**. Por segurança, todos os agentes devem tratá-lo como PRODUÇÃO, sem exceção, até eventual confirmação explícita em contrário. Não há autorização para procurar, selecionar ou assumir outro projeto como staging sem confirmação do responsável.

## Regras obrigatórias para todos os agentes

1. **Nunca tratar `peornypgltuueubmsucm` como staging.** É o Supabase de produção do Marcou.
2. **Proibido escrever nesse projeto sem autorização explícita e específica do responsável.** Isso inclui migrations, SQL DDL/DML, seed, criação/alteração de tabelas, índices, funções, triggers, policies, grants, buckets, usuários, dados, configurações e testes que persistam dados.
3. Consultas estritamente read-only para diagnóstico também são acesso a produção: só realizar quando o escopo da tarefa autorizar a auditoria/consulta. Nunca alegar que produção não foi acessada se consultas foram feitas.
4. Não executar testes de integração, smoke tests ou harnesses que escrevam dados contra produção. Não usar service-role de produção em testes locais, CI ou staging.
5. Antes de qualquer tarefa que exija escrita ou teste funcional com persistência, pedir ao responsável a identificação explícita de um projeto Supabase separado e confirmado como STAGING. Se não houver, interromper a etapa remota e limitar-se a testes locais/ambiente isolado.
6. Não deduzir o projeto de staging por nome, região, conexão disponível, variáveis, arquivos antigos ou histórico. A identificação precisa vir de confirmação do responsável.
7. Migrations devem ser validadas localmente e em staging confirmado antes de qualquer proposta para produção. A aplicação em produção exige autorização específica posterior, backup verificado, plano de rollback e janela aprovada.
8. Ao encontrar documentação antiga que classifique `peornypgltuueubmsucm` como staging, corrigir a documentação no mesmo trabalho e registrar a divergência. Esta página é a fonte canônica para identificação dos ambientes.

## Auditoria de 04/12/2026

A auditoria read-only feita anteriormente na ref `peornypgltuueubmsucm` foi, portanto, uma auditoria de **PRODUÇÃO**. Foram consultados histórico de migrations e metadados/schema. Nenhuma migration foi aplicada e nenhuma escrita/alteração foi realizada. O parecer técnico continua **NO-GO** para aplicar migrations 26–29 e para qualquer rollout, devido às divergências de histórico e ao problema de autorização da função de reserva descritos em `AUDITORIA-PRODUCAO-RECONCILIACAO-2026-12-04.md`.

A auditoria não confirma a existência de um ambiente de staging separado. Até que o responsável o identifique, staging permanece **não confirmado**.
