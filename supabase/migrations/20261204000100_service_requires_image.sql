-- #52/#84: imagem obrigatória para novos serviços.
-- `requires_image` marca serviços criados após a introdução da regra: a
-- Server Action exige arquivo de imagem validado pelo pipeline único de
-- mídia antes de inserir e bloqueia a remoção da imagem. Serviços legados
-- (criados antes desta migration) permanecem com `false` e mantêm
-- compatibilidade com placeholder até o prestador enviar uma imagem.
-- O banco registra apenas o marcador do contrato; a validação real do
-- arquivo continua no pipeline (src/server/media.ts).
alter table public.services
  add column if not exists requires_image boolean not null default false;

comment on column public.services.requires_image is
  'true para serviços criados após a imagem obrigatória (#52/#84); false para serviços legados, que mantêm compatibilidade com placeholder.';
