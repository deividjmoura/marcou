# Identidade, autenticação e áreas da conta

O Marcou usa **Supabase Auth** como fonte única de credenciais e identidade. Não há conta Firebase nem uma segunda identidade de aplicação. `auth.users.id` é a chave que relaciona o perfil privado e, quando existir, o negócio profissional.

## Fluxos implementados

- Cadastro e login com e-mail/senha; confirmação do e-mail é feita por token hash em `/auth/confirm`.
- Reenvio da confirmação por `auth.resend({ type: "signup" })`. Para qualquer endereço válido, o retorno é igual, sem indicar se a conta existe, já foi confirmada ou atingiu um limite.
- Google OAuth pelo Supabase Auth usando **PKCE**. O callback da aplicação é `/auth/callback`.
- Troca do code, cookies de sessão, provisionamento de perfil, renovação de sessão no `proxy.ts` e logout com `signOut`.
- Recuperação em `/esqueci-senha` e redefinição em `/redefinir-senha`. O pedido usa uma resposta não enumerável; um token de recuperação válido sempre termina em `/redefinir-senha`, inclusive quando o link é aberto em outro navegador.
- Destinos pós-autenticação validados localmente após decodificação repetida e normalização de URL. URLs absolutas externas, caminhos `//`, barras invertidas, controles e formas codificadas de escapar são recusados.
- As rotas que recebem `code` ou `token_hash` respondem `Cache-Control: private, no-store`, `Pragma: no-cache`, `Expires: 0` e `Referrer-Policy: no-referrer`. O código nunca exibe `error_description` do provedor; mensagens exibidas pela query de login também passam por allowlist.
- Páginas privadas exigem sessão. Se a sessão faltar, `requireUser` envia a pessoa ao login com um `next` seguro.

## Modelo de identidade, perfil e modos

- **Identidade única:** `auth.users.id` é a identidade da pessoa.
- **Perfil privado:** `public.profiles.id` referencia `auth.users.id` 1:1 e contém `display_name` e telefone. RLS limita a leitura/escrita à própria conta.
- **Negócio profissional:** `public.providers.owner_id` referencia a mesma identidade e é único. Os campos comerciais ficam em `providers`; a leitura pública continua condicionada às políticas existentes (por exemplo, negócio publicado), e ações profissionais dependem de ownership.
- **Preferência privada de navegação:** `public.account_preferences.preferred_mode` aceita somente `customer` ou `provider`. RPCs `get_preferred_mode()`/`set_preferred_mode(text)` derivam o ator de `auth.uid()`; a leitura retorna `customer` para contas sem provider próprio, e a escrita só grava `provider` se houver ownership.
- **Preferência não é autorização:** nenhum `role`, `user_id` ou `provider_id` do navegador concede acesso.

## Papéis combináveis e projeção pública (Issue #83)

- **Uma identidade:** `auth.users.id` identifica a pessoa. Não existe segunda conta para ser profissional.
- **Papel profissional:** derivado **somente** da existência de um registro em `providers` com `owner_id = auth.uid()`. Preferência de navegação (`account_preferences.preferred_mode`) **não** é autorização.
- **Perfil privado (`profiles`):** `display_name` e `phone` são privados; RLS limita leitura/escrita ao próprio usuário. Não são a página social pública.
- **Identidade pública do negócio (`providers`):** `slug`, `display_name`, `description` (e mídia futura) formam a projeção pública quando `is_published = true`. A URL canônica é `/p/{slug}`.
- **Slug / handle:** normalizado (minúsculas, sem diacríticos), único, 3–48 caracteres, e bloqueado contra nomes reservados da aplicação e da marca (`admin`, `login`, `painel`, `marcou`, etc.). Validação no domínio (`src/domain/identity/slug.ts`) e no schema Zod de entrada.
- **Visitante:** vê apenas a allowlist pública do provider publicado; ações privadas exigem autenticação e permissões existentes.

> Nota: a versão completa operacional de autenticação (templates de e-mail, OAuth Google, SMTP, handoff cloud) permanece no histórico da branch `main` e nos commits anteriores deste arquivo; esta entrega reforça o contrato de papéis e handle público sem alterar fluxos de auth.
