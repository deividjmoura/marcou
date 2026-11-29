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

## Fluxo de e-mail e templates

O cadastro e o reenvio passam `emailRedirectTo` como `/auth/confirm?next=<caminho-local-seguro>`. Em **Supabase Dashboard → Authentication → Email Templates**, personalize os links para que o endereço `RedirectTo` da solicitação seja a rota da aplicação e o token hash seja verificado no servidor.

### Confirm signup

Use este link no template **Confirm signup** (o `RedirectTo` já contém a origem e o `next` da solicitação):

```html
<a href="{{ .RedirectTo }}&amp;token_hash={{ .TokenHash }}&amp;type=email">
  Confirmar meu e-mail
</a>
```

`/auth/confirm` valida o `token_hash` por `verifyOtp`, cria os cookies de sessão e prepara `profiles`. Se o telefone ainda não estiver preenchido, direciona a pessoa para `/perfil` e depois retorna ao destino local solicitado.

### Reset Password

O pedido de recuperação fixa `RedirectTo` em `/auth/confirm?next=%2Fredefinir-senha`. Use no template **Reset Password**:

```html
<a href="{{ .RedirectTo }}&amp;token_hash={{ .TokenHash }}&amp;type=recovery">
  Redefinir minha senha
</a>
```

A rota verifica o token como `recovery` e ignora qualquer destino alternativo: sempre encaminha a `/redefinir-senha`. Assim, a sessão é criada no navegador que abriu o link, sem depender de um cookie PKCE guardado no navegador que solicitou o e-mail. Depois de atualizar a senha, o Marcou encerra a sessão e pede novo login.

Substitua o link padrão dos templates pelos exemplos acima. Não acrescente `error_description`, token ou code a um destino de login, não copie links completos para tickets e não use o token em logs.

## PKCE, callback e cookies

Os clientes são criados por `@supabase/ssr` em `src/lib/supabase/server.ts` e `src/lib/supabase/client.ts`, com `flowType: "pkce"`. No login Google, o Supabase guarda o `code_verifier` em cookie; o provedor retorna ao callback da aplicação com `code`, e `/auth/callback` troca esse code por uma sessão por meio de `exchangeCodeForSession`. O fluxo implícito com tokens em fragmento não é utilizado.

O entrypoint `src/proxy.ts`, ao lado de `src/app` conforme a estrutura Next.js 16 do projeto, chama `src/lib/supabase/proxy.ts`, que valida claims e propaga os cookies renovados. O callback e a confirmação mantêm a escrita de cookies no adaptador SSR. O logout chama `auth.signOut()` e redireciona para a página pública.

Falhas de consentimento, troca de code, confirmação ou carregamento de perfil resultam em mensagens genéricas escritas pelo Marcou. `error_description` não é lido nem encaminhado. Destinos dos links são restringidos a caminhos da própria aplicação por `safeNextPath`/`safeNextPathFromUrl` em `src/lib/identity.ts`.

## Modelo de identidade, perfil e modos

- **Identidade única:** `auth.users.id` é a identidade da pessoa.
- **Perfil privado:** `public.profiles.id` referencia `auth.users.id` 1:1 e contém `display_name` e telefone. RLS limita a leitura/escrita à própria conta. O nome de Google/cadastro só preenche um perfil sem nome; o telefone não é inferido.
- **Negócio profissional:** `public.providers.owner_id` referencia a mesma identidade e é único. Os campos comerciais ficam em `providers`; a leitura pública continua condicionada às políticas existentes (por exemplo, negócio publicado), e ações profissionais dependem de ownership.
- **Preferência privada de navegação:** `public.account_preferences.preferred_mode` aceita somente `customer` ou `provider`. A migration `20261123140000_account_modes.sql` cria a tabela privada e as RPCs `get_preferred_mode()`/`set_preferred_mode(text)`. Ambas derivam o ator de `auth.uid()`; a leitura retorna `customer` para contas sem provider próprio, e a escrita só grava `provider` se houver `providers.owner_id = auth.uid()`.
- **Preferência não é autorização:** nenhum `role`, `user_id` ou `provider_id` do navegador concede acesso. `/painel` e suas ações continuam buscando o negócio do usuário autenticado no servidor e o banco/RLS continuam sendo a fronteira de autorização.
- **Hub e seletor:** `/inicio` oferece as áreas Cliente e Profissional. O seletor também aparece em `/minha-conta` e `/painel`. Sem provider próprio, a preferência efetiva permanece Cliente; a opção Profissional leva ao setup, sem persistir o modo. Depois da criação, a ação pode salvar a preferência Profissional pela RPC (que valida o ownership no banco). Criar o negócio usa o mesmo `auth.users.id`, não cria outra conta e mantém `/minha-conta` e agendamentos de cliente disponíveis.

A migration `20261123140000_account_modes.sql` é aditiva, usa timestamp UTC único de 14 dígitos posterior a `20261123133000_harden_security_definer_grants.sql` e não altera as flags sociais nem o motor de reservas. Cada RPC nova `SECURITY DEFINER` fixa `search_path = pg_catalog, public`, revoga `EXECUTE` de `public`, `anon` e `authenticated` na própria migration e concede somente a `authenticated`; não depende do hardening anterior. A migration não foi aplicada a nenhum projeto Supabase remoto por esta entrega.

## Papéis combináveis e projeção pública (Issue #83)

- **Uma identidade:** `auth.users.id` identifica a pessoa. Não existe segunda conta para ser profissional.
- **Papel profissional:** derivado **somente** da existência de um registro em `providers` com `owner_id = auth.uid()`. Preferência de navegação (`account_preferences.preferred_mode`) **não** é autorização.
- **Perfil privado (`profiles`):** `display_name` e `phone` são privados; RLS limita leitura/escrita ao próprio usuário. Não são a página social pública.
- **Identidade pública do negócio (`providers`):** `slug`, `display_name`, `description` (e mídia futura) formam a projeção pública quando `is_published = true`. A URL canônica é `/p/{slug}`.
- **Slug / handle:** normalizado (minúsculas, sem diacríticos), único, 3–48 caracteres, e bloqueado contra nomes reservados da aplicação e da marca (`admin`, `login`, `painel`, `marcou`, etc.). Validação no domínio (`src/domain/identity/slug.ts`) e no schema Zod de entrada.
- **Visitante:** vê apenas a allowlist pública do provider publicado; ações privadas exigem autenticação e permissões existentes.

> Detalhes operacionais completos de templates de e-mail, OAuth Google, SMTP, DNS e handoff cloud permanecem documentados no histórico da `main` e em `docs/PLATFORM.md`. Esta seção fixa o contrato de papéis e handle público da #83.
