# Padrão de mídia — imagens de serviços

O padrão de mídia do Marcou usa o bucket público `service-images` para imagens
de serviços e avatares profissionais. Os dois fluxos compartilham o validador
server-side e o mesmo limite; cada tipo usa um prefixo e uma política de
propriedade específicos.

## Contrato

- Coluna: `public.services.image_path` (caminho relativo, não URL).
- Bucket: `service-images`, leitura pública, escrita/alteração/remoção somente
  pelo dono do prestador.
- Caminho: `providers/{provider_id}/services/{service_id}/{uuid}.{ext}`.
- Formatos aceitos: JPEG, PNG e WebP, identificados por magic bytes e dimensões;
  SVG e formatos desconhecidos são rejeitados.
- Limites no servidor: 5 MiB, 4096 px por lado e 16 megapixels.
- O cliente pode filtrar formatos no seletor, mas não é autoridade de validação.
- Substituição atualiza primeiro a referência do serviço; só depois tenta apagar
  o objeto anterior. Falha de limpeza pode deixar objeto órfão, nunca referência
  quebrada. Remoção limpa a referência antes de apagar o arquivo.

## Avatar do profissional (#53)

- Coluna: `public.providers.avatar_path` (caminho relativo, nunca URL).
- Migration: `20261128000600_provider_avatar_storage.sql`, posterior à migration
  de imagens de serviços.
- Caminho: `providers/{provider_id}/avatar/{uuid}.{ext}`.
- Bucket: o mesmo `service-images`; leitura pública intencional para a página
  pública do profissional; escrita/alteração/remoção somente pelo dono do
  registro `providers`.
- Upload, substituição e remoção usam o mesmo validador JPEG/PNG/WebP, limite
  5 MiB, 4096 px por lado e 16 MP. A referência do perfil é atualizada antes
  da tentativa de apagar o objeto anterior; falha de limpeza pode deixar órfão,
  nunca uma referência quebrada.
- A Server Action deriva o prestador por `requireUser()` +
  `getOwnedProvider(user.id)`; não recebe `provider_id` do navegador. A
  política de Storage repete a checagem `providers.owner_id = auth.uid()`.

## Segurança e testes

As políticas de `storage.objects` conferem bucket, formato do caminho e
propriedade do recurso: para serviços, o vínculo serviço/prestador; para avatar,
o registro de `providers`; em ambos os casos `providers.owner_id = auth.uid()`.
A leitura pública é intencional para os recursos exibidos na página pública;
dados privados do prestador não são adicionados aos payloads públicos. O painel
usa preview local e fallback por iniciais; a página pública usa texto alternativo
com o nome do profissional.

O harness PostgreSQL emula somente `storage.buckets`, `storage.objects` e
`storage.foldername()` necessários para exercitar RLS e ownership. Ele **não**
executa nem valida o serviço real Supabase Storage, CDN, upload HTTP, MIME
scanner remoto ou cache. A validação real do Storage permanece pendente para o
responsável no roteiro de produção; nenhuma configuração remota é alterada
nesta PR.

## Capa do estabelecimento e variantes otimizadas (#84 / PR #199)

- Coluna: `public.providers.cover_path` (`providers/{provider_id}/cover/{uuid}.{ext}`) e flag `public.services.requires_image` (`20261205020000_provider_cover_and_media_variants.sql`).
- Cada upload de avatar, capa ou imagem de serviço gera variante WebP otimizada sem metadados EXIF/GPS via `sharp` em subpasta `optimized/{uuid}.{ext}` (`src/server/media-variants.ts`), consumida por `optimizedMediaUrl`.
- Reconciliação pura (`src/lib/social/media-reconciliation.ts`) e de servidor (`src/server/media-reconciliation.ts`) detecta objetos órfãos e referências quebradas.

## Pipeline de mídia social com OCR e leases (`#84` Frente B / #200, consolidada na #207)

- Migration `20261205030000_social_media_pipeline.sql` revoga escrita direta de `authenticated` em `public.social_post_media` e remove políticas de escrita direta no bucket `social-media`.
- Toda imagem de rascunho social passa por `uploadPostMedia` (`src/server/media.ts`): validação estrutural + normalização WebP sem EXIF + OCR local determinístico em `worker_threads` (`tesseract.js` + `@tesseract.js-data/por`, timeout e quarentena de worker em `src/lib/social/media-ocr.ts`) + política anti-contato/preço (`src/lib/social/media-policy.ts`).
- Persistência atômica via ledger server-only `public.social_media_objects` (`reserve_social_media`, `attach_social_media`, `clear_social_media`, `claim_social_media_orphans`) e resolução pública segura via `GET /social/media/[id]/[position]` (`resolve_social_post_media`).

## Posts sociais: limites, OCR, bucket, coleta e rollback (#200)

Estado verificado na `main` `1fb285a`. Auditoria de fechamento da #200 em
comentário na própria issue (matriz critério → evidência).

### Contrato de envio

- Ação: `savePostMediaAction` (`src/app/social/novo/actions.ts`) → `uploadPostMedia`
  (`src/server/media.ts`). Só funciona com `MARCOU_SOCIAL_BACKEND_ENABLED=true`
  e Supabase configurado; caso contrário responde "indisponível" sem tocar no banco.
- Somente rascunhos (`draft`) do próprio prestador. A identidade vem de
  `auth.uid()` e é revalidada nas RPCs. Post publicado não aceita upload.
- Quantidade: de 1 a 4 imagens; `before_after` exige exatamente 2.
- Texto alternativo: obrigatório, de 6 a 160 caracteres, um por imagem.
- Arquivo: até 5 MiB, JPEG, PNG ou WebP identificados pelos bytes. Imagens
  animadas são recusadas. A imagem é decodificada com `sharp`, reorientada,
  reduzida para no máximo 2400 px por lado e salva em WebP sem metadados
  (EXIF/GPS). Mínimo de 240 px por lado.
- Caminho gerado no servidor: `providers/{provider_id}/posts/{post_id}/{uuid}.webp`.
- Estados do ledger `social_media_objects`: `staging` (lease de 1 h até vincular),
  `attached` (referenciado) e `deleting` (tombstone de coleta; um trigger impede
  reinserir o objeto nesse estado).

### Inspeção OCR: o que garante e o que não garante

**Garante:**

- O texto impresso é lido por OCR local (`tesseract.js`, modelo em português,
  em `worker_threads`, sem chamada de rede) antes de qualquer upload.
- Retêm a imagem: sequência de 8 ou mais dígitos com separadores (telefone),
  e-mail, palavras de contato (WhatsApp, Telegram, telefone, contato, ligue),
  preço (R$, $, €, £, "reais", valores com vírgula ou ponto decimal, "a partir
  de") e uma lista curta de termos proibidos.
- Falha, timeout de 20 s, OCR ocupado, confiança abaixo de 60 com texto
  reconhecido ou arquivo que não decodifica também retêm (fail-closed).
- A mensagem ao usuário e o log (`social_media_held`) trazem somente o código do
  motivo, nunca o texto reconhecido.

**Não garante:**

- Não é classificador visual. Não detecta nudez, violência, armas, marcas
  d'água ou conteúdo impróprio sem texto. A moderação visual é a Issue #104.
- Texto muito pequeno, distorcido, manuscrito, de baixo contraste ou em idioma
  diferente do português pode não ser reconhecido. Texto lido só em parte pode
  passar.
- Os filtros textuais são de lista e conservadores. Não cobrem sinônimos, grafias
  disfarçadas, emojis nem texto codificado. É uma triagem, não uma garantia.
- Não há reprocessamento de imagens antigas. Objetos do bucket legado
  `social-media` não passam pelo OCR; são apenas candidatos à coleta quando
  não têm referência.

### Bucket público e decisão pendente (OWNER_DECISION)

- `service-images` é público para leitura. Imagens de rascunho e de publicação
  ficam nele. A leitura direta por URL só é possível para quem conhece o caminho.
- Os caminhos usam UUID v4 e não aparecem em payloads públicos de rascunhos.
  Mesmo assim, UUID não é autorização (`docs/CONTRATO-DOMINIO-MARCOU-SOCIAL.md`).
  Esse risco residual está registrado.
- Alternativa: bucket privado com URLs assinadas de curta duração (ver
  `docs/HANDOFF-PROXIMO-AGENTE.md`, item P7, e `docs/PROPOSTA-SCHEMA-SOCIAL.md`).
  Não implementada. Depende de decisão do responsável e de plano de migração.

### Resolução pública

- `GET /social/media/[id]/[position]` responde 307 para a URL só quando o post
  está publicado, o prestador está publicado e a mídia está `attached`. Nos
  outros casos responde 404. Respostas com `Cache-Control: no-store` e
  `X-Content-Type-Options: nosniff`.
- Se a imagem falhar no navegador, `PostImage` mostra "Imagem indisponível" com
  botão "Tentar novamente" (com `role="status"`).

### Coleta de órfãos (job interno)

- Funções: `claim_social_media_orphans` (somente `service_role`) e
  `reconcilePostMedia` (`src/lib/social/media-reconciliation.ts`).
- Regras: só objetos com mais de 24 h e sem referência em `social_post_media`;
  leases e tombstones no ledger; trigger de fencing; remoção pela API do Storage
  com nova tentativa em caso de falha.
- **Estado atual: não agendado.** Nenhuma rota ou cron da `main` chama
  `reconcilePostMedia`. A integração ao `GET /api/cron` está na PR #209, que
  depende de decisão sobre produção. Ativar somente com autorização explícita
  do responsável e após pré-checagem.

### Rollback dos posts sociais

- **Operacional (recomendado):** remover ou desligar `MARCOU_SOCIAL_BACKEND_ENABLED`
  (valor diferente de `true`). O envio de imagens de post fica indisponível e
  nenhuma escrita é feita no banco.
- **Não** reverter o código para a versão anterior à #207 sem plano. A migration
  `20261205030000` revogou a escrita direta de `authenticated` em
  `social_post_media`; a versão anterior tentaria gravar diretamente e falharia.
- Não remover bucket, policies, colunas, tabela ledger, objetos ou triggers de
  forma automática. Correções de schema entram em migration nova, forward-only,
  com backup e inventário, como descrito na seção de rollback abaixo.
- Coleta: mantenha o job não agendado. Objetos sem referência permanecem no bucket
  até uma execução autorizada.

### Evidências e limites da validação

- Local, em `1fb285a`: `lint` (0 erros), `typecheck`, `audit` (0 falhas),
  `vitest` (98 arquivos, 775 testes), `test:db` (cadeia completa; `social-media-check`
  61/0; `media-reconciliation-check` 14/0) e `build`.
- CI remoto `quality` do SHA `1fb285a`: success.
- O harness usa PostgreSQL embutido com `storage.*` emulado. Storage real, CDN
  e OCR no ambiente de produção não foram validados.

## Rollback

O rollback de código é seguro enquanto `image_path` e `avatar_path` permanecem
nullable: a versão anterior ignora as colunas e os serviços continuam agendáveis. Não remover
bucket, coluna ou objetos automaticamente. Uma remoção completa exige backup,
inventário dos objetos e decisão explícita do responsável; deve ser feita por
nova migration forward-only que remova políticas/bucket/coluna somente depois
de confirmar que nenhum serviço ainda referencia os arquivos.
