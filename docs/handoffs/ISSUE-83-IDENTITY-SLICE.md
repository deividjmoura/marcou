# Issue #83 — Fatia inicial: papéis combináveis e handle público

**Branch:** `feat/83-combinable-roles-social-profiles`  
**PR:** #179 (draft)

## Entregue nesta fatia

1. **Domínio** `src/domain/identity/slug.ts`
   - `normalizeProviderSlug` — minúsculas, remove diacríticos, espaços/underscores → hífen
   - `RESERVED_PROVIDER_SLUGS` — rotas da app + marca (`admin`, `login`, `painel`, `marcou`, …)
   - `validateProviderSlug` — 3–48 chars, formato, reserved
   - Mensagens amigáveis para UI

2. **Validação** — `providerInputSchema` / `providerSettingsSchema` rejeitam handles reservados e normalizam o slug antes de persistir.

3. **Testes** — `slug.test.ts` + cobertura em `validation.test.ts`.

## Modelo de papéis (já na base + documentado)

| Conceito | Fonte de verdade |
|---|---|
| Identidade única | `auth.users.id` |
| Perfil privado | `profiles` (RLS: só o dono) |
| Papel profissional | existência de `providers.owner_id = auth.uid()` |
| Preferência de UI | `account_preferences.preferred_mode` (não autoriza) |
| Handle público | `providers.slug` → rota `/p/{slug}` |
| Projeção pública | allowlist quando `is_published` |

**Invariante:** papel, ownership e visibilidade **nunca** vêm do navegador.

## Fora desta fatia

- Migration nova (não necessária para dual-role já modelado)
- UI de perfil social expandido (#86)
- Feed / follows / posts
- Aplicação remota de migrations

## Rollback

Reverter a PR. Sem mudança de schema remoto.
