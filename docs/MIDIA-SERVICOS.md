# Padrão de mídia — imagens de serviços

O padrão de mídia do Marcou usa o bucket público `service-images` para imagens
de serviços, avatares e capas profissionais. Todos os fluxos passam por UM
único pipeline server-side em `src/server/media.ts`: validação server-side,
caminho gerado pelo servidor, ownership enforcement via RLS do Storage e
substituição/remoção com cleanup. Cada tipo usa um prefixo e uma política de
propriedade específicos, mas compartilha o mesmo validador e limite.

## Contrato

- Pipeline unificado: `src/server/media.ts` — `uploadMedia`/`removeMedia`
  absorvem o validador `inspectServiceImage` (JPEG/PNG/WebP, 5 MiB, 4096 px por
  lado, 16 MP, SVG bloqueado). `provider-avatar.ts` e `service-images.ts`
  delegam a este pipeline; não há segunda via de upload.
- Colunas: `public.services.image_path`, `public.providers.avatar_path`,
  `public.providers.cover_path` (caminho relativo, não URL).
- Bucket: `service-images`, leitura pública, escrita/alteração/remoção somente
  pelo dono do prestador.
- Caminhos:
  - serviço: `providers/{provider_id}/services/{service_id}/{uuid}.{ext}`
  - avatar: `providers/{provider_id}/avatar/{uuid}.{ext}`
  - capa: `providers/{provider_id}/cover/{uuid}.{ext}`
- Formatos aceitos: JPEG, PNG e WebP, identificados por magic bytes e dimensões;
  SVG e formatos desconhecidos são rejeitados.
- Limites no servidor: 5 MiB, 4096 px por lado e 16 megapixels.
- O cliente pode filtrar formatos no seletor, mas não é autoridade de validação.
- Substituição atualiza primeiro a referência; só depois tenta apagar o objeto
  anterior. Falha de limpeza pode deixar objeto órfão, nunca referência quebrada.
  Remoção limpa a referência antes de apagar o arquivo.
- Hook de inspeção pré-publicação (#104): `runMediaInspection` é invocado antes
  do upload; por padrão aprova. A Frente B (OCR/phone/price) pluga a lógica de
  retenção via `setMediaInspectionHook`. Enquanto não plugada, o fluxo não
  bloqueia.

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

## Capa do negócio (#84)

- Coluna: `public.providers.cover_path` (caminho relativo, nunca URL).
- Migration: `20261204000000_provider_cover_storage.sql`.
- Caminho: `providers/{provider_id}/cover/{uuid}.{ext}`.
- Bucket: o mesmo `service-images`; leitura pública intencional para a página
  pública do profissional; escrita/alteração/remoção somente pelo dono do
  registro `providers`.
- Upload, substituição e remoção usam o mesmo validador e o mesmo limite do
  avatar. A Server Action `saveProviderCoverAction` deriva o prestador da
  sessão e repete a checagem `providers.owner_id = auth.uid()` na política.
- A capa aparece no topo da página pública `/p/[slug]` (banner) e é preferida
  no Open Graph; o `alt` usa o nome do prestador.

## Imagem obrigatória para novos serviços (#52/#84)

- Coluna: `public.services.requires_image` (boolean, `not null`, default `false`)
  via migration `20261204000100_service_requires_image.sql`.
- Regra: **novos serviços** (criados após a migration) exigem arquivo de imagem
  validado pelo pipeline único — a Server Action `saveServiceAction` rejeita o
  `intent=create` sem arquivo antes de inserir o serviço (o erro de preço/sinal/
  schema tem precedência para feedback de campos comuns).
- **Serviços legados** (`requires_image = false`, criados antes da regra)
  mantêm compatibilidade: a atualização sem nova imagem não exige imagem, o
  preview usa placeholder, e a remoção da imagem permanece permitida.
- **Remoção bloqueada** para serviços com `requires_image = true`: a checagem
  ocorre na Server Action (defesa no servidor, não apenas na interface) após a
  atualização dos dados do serviço — a imagem atual permanece vinculada.
- Se o upload falhar depois do insert (sem transação nativa entre insert e
  upload), o serviço permanece criado e o erro pede o reenvio da imagem; o
  serviço só atende à regra depois do reenvio bem-sucedido.

## Reconciliação de mídia (#84)

- Garantia de consistência entre as referências no banco (`services.image_path`,
  `providers.avatar_path`, `providers.cover_path`) e os objetos do bucket
  `service-images`:
  - **referência quebrada**: caminho referenciado no banco sem objeto no
    Storage (ex.: objeto apagado por fora do pipeline);
  - **órfão**: objeto no Storage sem referência no banco (ex.: falha de
    cleanup após substituição/remoção).
- A pipeline já garante que falhas de cleanup **nunca** produzam referência
  quebrada: a referência é atualizada/removida antes da tentativa de apagar
  o objeto. A reconciliação detecta os resíduos (órfãos) e referências
  quebradas introduzidas por operações fora do pipeline, orientando a
  limpeza corretiva.
- Lógica canônica pura: `src/server/media-reconciliation.ts`
  (`reconcileMedia`/`findOrphanObjects`/`findBrokenReferences`), testada em
  unidade (`src/server/media-reconciliation.test.ts`).
- Harness de integração: `scripts/media-reconciliation-check.mjs` (ligado ao
  `npm run test:db`) aplica as migrations no PostgreSQL embutido e exercita
  substituição com/sem cleanup, remoção, deleção por fora do pipeline, check
  de formato e scoping por bucket. O harness emula somente
  `storage.buckets`/`storage.objects`/`storage.foldername()`; a validação
  real do Storage permanece pendente para o responsável no roteiro de
  produção.

## Variantes otimizadas (#84)

- Cada upload do pipeline único gera, além do objeto original, uma **variante
  otimizada**: redimensionada para a dimensão máxima (1280 px, sem ampliar
  imagens menores) e recomprimida na mesma extensão (JPEG/PNG/WebP), gerada
  server-side com sharp (`src/server/media-variants.ts`).
- Caminho da variante, derivado deterministicamente do original:
  `providers/{provider}/{avatar|cover|services/{service}}/optimized/{uuid}.{ext}`
  (`optimizedMediaPath`). A referência no banco continua apontando para o
  original; a variante é um objeto acompanhante no mesmo bucket.
- **Invariante:** a referência no banco só é atualizada depois que a variante
  está no Storage — uma referência nunca fica sem sua variante. Falha na
  geração/envio da variante apaga o original enviado e aborta o upload.
- URLs públicos (`avatar_url`, `cover_url`, `image_url`) servem a **variante**
  (`src/server/bookings.ts`/`src/server/services.ts` derivam o caminho); o
  original permanece como fonte de qualidade e para regenerações.
- Substituição e remoção limpam o original **e** a variante juntos
  (`companionObjectPaths`); caminhos residuais fora da gramática canônica
  limpam só o original, sem falhar o cleanup.
- Gramática de caminhos ampliada para o segmento opcional `optimized/` via
  migration `20261204000200_media_optimized_variants.sql` (constraints de
  formato e políticas de Storage derrubadas e recriadas com os mesmos nomes;
  a checagem de ownership via `providers.owner_id = auth.uid()` não muda).
- O harness de reconciliação exclui as variantes derivadas da contagem de
  órfãos e verifica a gramática de variantes (14 verificações).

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

## Rollback

O rollback de código é seguro enquanto `image_path` e `avatar_path` permanecem
nullable: a versão anterior ignora as colunas e os serviços continuam agendáveis. Não remover
bucket, coluna ou objetos automaticamente. Uma remoção completa exige backup,
inventário dos objetos e decisão explícita do responsável; deve ser feita por
nova migration forward-only que remova políticas/bucket/coluna somente depois
de confirmar que nenhum serviço ainda referencia os arquivos.
