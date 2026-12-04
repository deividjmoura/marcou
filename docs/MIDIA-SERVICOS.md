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

## Rollback

O rollback de código é seguro enquanto `image_path` e `avatar_path` permanecem
nullable: a versão anterior ignora as colunas e os serviços continuam agendáveis. Não remover
bucket, coluna ou objetos automaticamente. Uma remoção completa exige backup,
inventário dos objetos e decisão explícita do responsável; deve ser feita por
nova migration forward-only que remova políticas/bucket/coluna somente depois
de confirmar que nenhum serviço ainda referencia os arquivos.

## Posts — Frente B (#200, parte de #84)

### Contrato e integração com #91 / Frente A

- Entrada única: `uploadPostMedia(postId, files, alternatives)` em
  `src/server/media.ts`. Não aceita bucket, path, provider, MIME, dimensão,
  papel, aprovação nem identidade do cliente. Obtém `auth.getUser()`, lê o
  rascunho com RLS e repete ownership/estado nas RPCs privilegiadas.
- `removePostMedia(postId)` limpa referências atomicamente; o job recolhe os
  objetos depois. Substituição é de **todo o lote**, atomicamente, sem estado
  intermediário de antes/depois exposto.
- #91 cria o rascunho real e pode navegar para
  `/social/novo/midia/{postId}` ou montar `DraftMediaEditor`. A rota exige flag
  `MARCOU_SOCIAL_BACKEND_ENABLED`, configuração, sessão e rascunho próprio;
  **não** cria/publica posts implicitamente. As ações em
  `src/app/social/novo/actions.ts` retornam erro/sucesso sanitizados. O compositor
  demo continua explicitamente sem persistência. Antes de publicar, #91 precisa
  aguardar `approved: true`; nunca interpretar uma retenção como sucesso.
- O arquivo `media.ts` incorpora o contrato de mídia da Frente A em
  `5c687cff` (PR #199), sem modificar `service-images.ts`, `provider-avatar.ts`,
  painel, perfil público nem booking engine. Na base desta PR (main `4c549c3`)
  esses fluxos continuam como estavam; #199 faz a delegação dos wrappers.
  Conciliação futura deve preservar **as funções aditivas de posts** e o hook
  obrigatório, não substituir o arquivo inteiro pela versão sem posts.

### Bucket, caminho e metadados

- Bucket: **público existente `service-images`**, sem alterar sua configuração
  nem criar policy pública/listagem nova. Decisão private + signed URLs é
  **OWNER_DECISION pendente**, conforme `SEGURANCA-ISOLAMENTO.md` §5.1.
- Caminho gerado no servidor/DB:
  `providers/{provider_uuid}/posts/{post_uuid}/{random_uuid}.webp`.
- Entrada: JPEG/PNG/WebP por magic bytes **e decode completo**; até 5 MiB,
  4096 px/lado, 16 MP, ao menos 240 px/lado; animação/SVG/corrompidos rejeitados.
  Entre 1 e 4 imagens (exatamente 2 para antes/depois), alt de 6–160 caracteres.
  Contato/preço/texto proibido também são recusados no alt.
- Saída canônica: orientação normalizada, WebP quality 85, até 2400 px/lado,
  sem ampliar, sem EXIF/GPS. Só esta versão otimizada é persistida; não há
  original público nem coleção de thumbnails adicionais nesta entrega.
- `social_post_media` guarda path, posição, papel derivado do tipo do post,
  aspecto derivado das dimensões reais, largura/altura e alt validado.
  `social_media_objects` guarda bucket/path/post/estado/data; **nenhum OCR ou
  imagem bruta**. Leases ativas limitadas a quatro por rascunho, por uma hora.
- O browser não pode inserir/alterar/remover `social_post_media`, gravar no
  prefixo público de posts nem no antigo `social-media`. A policy de leitura do
  próprio dono continua; todas as RPCs novas são exclusivas de `service_role`.
- Resolver `/social/media/{postId}/{position}` responde 307 para URL pública
  somente com referência inspecionada + post publicado + provider publicado.
  Respostas do resolver usam `no-store`; o objeto usa cache de uma hora.
  UUIDs/path no URL público são intencionais e não contêm nomes de arquivo
  enviados pelo usuário. Mídia legada privada **não é promovida/assinada** sem
  reinspeção. A UI tem fallback/retry para indisponibilidade.

### Hook de inspeção real, sem serviço externo

`runPostMediaInspection(file)` é o hook obrigatório e byte-aware de posts.
Chama `preparePostImage` → decode/normalização → OCR local → política textual.
Ele **não pode ser trocado** por `setMediaInspectionHook`: esse setter e
`defaultMediaInspection` continuam aprovando por padrão apenas os fluxos
legados; não são autoridade para aprovar posts.

O lote inteiro é inspecionado **antes do primeiro upload público**. Detecção
retorna `{ approved: false, reason }`, sem objeto público nem novo vínculo;
o post permanece rascunho e referências anteriores ficam intactas. Códigos
estáveis: `contact_detected`, `price_detected`, `prohibited_text`,
`inspection_unavailable`. Erro/timeout/baixa confiança não aprovam.

Dependências locais fixadas: `sharp` (Apache-2.0; distribuição binária libvips LGPL-3.0-or-later),
`tesseract.js` (Apache-2.0) e modelo npm `@tesseract.js-data/por` (pacote MIT,
traineddata Tesseract Apache-2.0). Justificativa: decode real, remoção de metadata
sensível e OCR offline sem contratação/transmissão a terceiro. O modelo por
reconhece caracteres latinos/dígitos, incluindo textos simples em inglês.
O modelo ocupa aproximadamente 8 MiB instalado; o runtime inclui WASM/nativos.
Alternativa sem dependências (só headers/regex do cliente) **não** faz OCR nem
validação de decode real. Arquivos do worker/modelo/WASM são incluídos no tracing
Next; não há download de CDN em runtime. Uma inspeção por processo, worker
terminado após uso, timeout total de 20 s, heap JS limitado a 256 MiB (WASM e
libvips também consomem memória fora desse heap). Processo ocupado retém/retry. Falhas de upload podem deixar leases ativas;
novas tentativas respeitam a quota e podem aguardar a expiração de uma hora.
O encerramento do worker tem prazo próprio de 1 s além dos 20 s de OCR. Se
`terminate()` falhar ou não confirmar a parada, retorna erro sanitizado e mantém
a admissão bloqueada até o evento de saída. Se a saída nunca ocorrer, requer
reciclagem do processo pelo operador/runtime; nunca se inicia um worker
substituto ilimitadamente. Diagnósticos de erro tardios também são descartados.
Testes com relógio/worker controlados verificam timeout de inicialização e
encerramento, exclusão mútua, saída inesperada, mensagens de outros jobs e
recuperação só após saída confirmada; testes de OCR real continuam separados.
O limite de multipart das Server Actions é 21 MiB para até 4 × 5 MiB + campos;
a validação server-side continua obrigatória.

Logs registram somente evento/código/contagem/booleano. Nem OCR, nome de arquivo,
alt, path, usuário, valores detectados nem erro bruto de biblioteca são logados.
stdout/stderr do worker nativo são capturados e descartados.

**Limites:** OCR é heurístico: letras desenhadas, texto minúsculo/rotacionado,
obfuscação, idiomas não suportados e falsos positivos/negativos exigem revisão.
OCR vazio após execução bem-sucedida não prova ausência de texto.
A lista textual de conteúdo proibido não é um classificador visual de nudez,
violência, direitos autorais ou consentimento. Moderação visual/revisão humana
continua em #104; esta entrega não declara essa política integralmente resolvida.

### Reconciliação interna e corridas

`reconcilePostMedia()` (`src/lib/social/media-reconciliation.ts`) é um job
**server-only**, sem rota, Server Action ou execução por cliente. Um worker
interno autorizado importa essa função usando credenciais de serviço; a
implantação/agendamento operacional não foi ativada nesta entrega.

1. RPC `claim_social_media_orphans(100)` inventaria `storage.objects`: somente
   prefixos de posts no bucket público e o prefixo legado `social/{provider}/{post}`
   do bucket privado. Nunca avatar/capa/serviço/outro bucket.
2. Só candidatos com objeto de mais de 24 horas e sem referência válida em
   `social_post_media` entram. Lease recente impede coleta; expirou há uma hora
   não pode mais finalizar, e só entra na coleta depois de 24 horas.
3. Advisory lock por path + ledger/tombstone `deleting` + trigger de fence
   serializam anexação/GC. Recheca referência **depois** de obter o lock. Tombstone
   persistente proíbe ressuscitar objetos enquanto a exclusão física é repetida.
4. A remoção física usa **API Storage**, nunca `DELETE FROM storage.objects`.
   Falha de exclusão mantém a claim para retry. Logs só contam sucesso/falha.
   RPC sem sucesso não dispara nenhuma exclusão.
5. Resposta perdida de `attach_social_media` pode esconder commit: nesse caso
   **não se apagam os novos objetos especulativamente**; reconciliação consulta
   a referência verdadeira. Em falha anterior à tentativa de vínculo, remove
   apenas os novos paths reservados. Cleanup imediato de substituição só aceita
   path canônico do mesmo provider/post (uma referência antiga forjada nunca
   pode apagar avatar/serviço/objeto de outro tenant com service_role).

O lote do job é limitado a 100. Falhas persistentes nos primeiros candidatos
podem atrasar os seguintes: monitorar `failed` e repetir após resolver a causa.
Leases/tombstones são retidos no ledger (sem PII); política de compactação e
scheduler são decisões operacionais futuras, não remoção automática arriscada.
URLs públicas continuam acessíveis enquanto o objeto/cache existir, mesmo após
arquivar/remover o post. O resolver bloqueia novos redirects, mas não revoga
URLs já conhecidas — característica do bucket público, não um controle de acesso.

### Migration, testes e rollback

Migration **nova** `20261204143000_social_media_pipeline.sql`; não altera a
migration histórica de posts. Matriz de privilégios inclui a tabela interna e
redução de escrita do cliente; harness de isolamento inclui o ledger interno.
O harness de fundação mantém os testes de forma, mas escreve as fixtures de mídia
como servidor, pois essa agora é a única autoridade de escrita. O novo harness
`social-media-check` prova negativas de clientes/tenants, policies de Storage,
leases, resolver e corrida real GC/anexação (observa bloqueio no PostgreSQL).
Há OCR real em imagens sintéticas, testes de retenção de lote sem upload,
falhas de OCR/decode, remoção/substituição e perda de resposta do vínculo.

Rollback: desligar a feature de posts e parar worker antes de reverter código.
Não restaurar os grants/policies de escrita de browser (reabriria o bypass de
OCR). Preservar ledger/objetos/referências para inventário/backup. Qualquer remoção
de tabela/função será forward-only, após drenar leases; não apagar bucket nem
alterar outros fluxos. Nenhuma migration é aplicada remotamente por esta PR.
Validação HTTP/CDN/Storage/JWT real em staging, revisão visual 390/1440 e
orçamento de memória/latência no runtime Netlify permanecem pendentes do dono.
