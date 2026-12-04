# Instruções para agentes — Marcou

Estas instruções se aplicam a agentes de IA e colaboradores que trabalhem neste repositório.


> **ALERTA CRÍTICO — AMBIENTES SUPABASE (04/12/2026):**
> A ref `peornypgltuueubmsucm` (`sa-east-1`) é **PROVAVELMENTE PRODUÇÃO**, conforme informação do responsável; por segurança, trate como produção até confirmação explícita em contrário. Nunca a trate como staging. Nenhum agente pode executar migrations, SQL de escrita, testes persistentes, seeds, alterações de dados/schema/policies/grants/buckets ou configurações nesse projeto sem autorização explícita e específica. Um projeto STAGING separado **não está identificado/confirmado**; não invente nem deduza sua ref. Antes de qualquer teste remoto com escrita, peça ao responsável a identificação do staging. Consulte `docs/AMBIENTES-SUPABASE.md`, fonte canônica obrigatória.


## Padrão de escopo e de entrega

Antes de iniciar qualquer issue, leia `docs/PADRAO-DE-ESCOPO.md` (Definition of Ready/Done, guardrails de segurança e priorização). Se a issue tiver um comentário "Escopo refinado", ele prevalece sobre o corpo original. Para issues sem esse comentário, publique um antes de implementar.

## Releases do GitHub: sempre consultar o responsável

Ao concluir uma tarefa, antes de encerrar o trabalho, o agente deve avaliar se o estado atual da `main` justifica uma nova GitHub Release.

### Quando considerar uma release
Considere sugerir uma release quando:
- uma entrega funcional relevante foi concluída e integrada à `main`;
- os testes aplicáveis passaram;
- a documentação e o `CHANGELOG.md` estão atualizados;
- não há bloqueadores conhecidos que tornem a versão inadequada para ser identificada como entrega.

Não sugira uma release apenas por alterações pequenas, refatorações internas sem impacto relevante ou merges isolados que façam parte de uma entrega ainda incompleta.

### Pergunta obrigatória ao usuário
Quando houver justificativa, pergunte explicitamente ao responsável antes de encerrar:

> Esta entrega (junto com as mudanças acumuladas desde a última release) já justifica publicar uma nova GitHub Release? Quer que eu prepare/publice uma versão agora?

Na pergunta, informe resumidamente:
- o que será incluído;
- a versão sugerida (SemVer);
- se recomenda classificar como alpha, beta ou estável;
- o resultado dos testes e eventuais limitações.

Se não houver justificativa, informe brevemente que não recomenda uma release neste momento e explique por quê.

### Aprovação e publicação
- **Nunca criar tag, GitHub Release ou publicar uma versão sem autorização explícita do responsável.**
- A pergunta não equivale a autorização.
- Se o usuário aprovar, confirme o conteúdo acumulado desde a release anterior, confira o changelog, escolha/valide a tag e prepare as notas da versão.
- Não publique uma versão estável se houver testes obrigatórios falhando ou bloqueadores conhecidos. Explique o impedimento e proponha uma pré-release somente se fizer sentido.
- Não reescreva ou apague releases existentes sem autorização.

## Relação com o changelog
Toda alteração relevante integrada à `main` deve estar registrada no `CHANGELOG.md`. As notas da GitHub Release devem resumir as mudanças acumuladas desde a release anterior, sem inventar funcionalidades ou testes.
