/**
 * G12 — auditoria de RLS e isolamento entre clientes/tenants.
 *
 * Complementa (não substitui) `scripts/privileges-check.mjs` (privilégios por
 * tabela) e `scripts/db-check.mjs` (fluxos do motor de reservas) com uma
 * verificação dedicada a *quem enxerga o quê*:
 *
 *   1. catálogo: RLS em toda tabela base, views com `security_invoker`,
 *      nenhuma política de escrita para `public`/`anon`, nenhuma política de
 *      escrita sem `WITH CHECK`/`auth.uid()`, leitura pública só nas tabelas
 *      allowlistadas, tabelas internas sem política alguma, RPCs SECURITY
 *      DEFINER com `search_path` fixo e EXECUTE apenas pelos papéis previstos;
 *   2. fluxos: massa com dois tenants, um prestador oculto, dois clientes e um
 *      usuário alheio; cada leitura/escrita cruzada é tentada como o papel
 *      real (`anon`, `authenticated`, `service_role`);
 *   3. Storage: bucket público de imagens, mas escrita apenas no próprio
 *      caminho `providers/<provider>/…`.
 *
 * Qualquer tabela/política/função nova que fuja dos contratos declarados aqui
 * falha o `npm run test:db` e precisa de revisão explícita — é assim que o
 * isolamento continua testado quando o schema evoluir.
 *
 * Uso: node scripts/rls-isolation-check.mjs
 */
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { readdir, readFile, rm } from "node:fs/promises";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { bootstrapStorageHarness } from "./storage-harness.mjs";

const { Client } = pg;
const PORT = 55467;
const PASSWORD = "marcou-rls-isolation";
const DATABASE = "marcou_rls_isolation";
const MIGRATION_DIRECTORY = path.join(process.cwd(), "supabase", "migrations");

/** Tabelas que qualquer visitante pode ler de propósito (páginas públicas). */
const PUBLIC_READ_TABLES = [
  "availability_exceptions",
  "availability_rules",
  "legal_documents",
  "providers",
  "service_categories",
  "service_category_aliases",
  "service_category_versions",
  "services",
].sort();

/** Tabelas operacionais: RLS ativa, nenhuma política, nenhum privilégio de cliente. */
const INTERNAL_ONLY_TABLES = [
  "app_runtime_config",
  "booking_calendar_events",
  "calendar_connections",
  "calendar_sync_outbox",
  "email_delivery_queue",
  "feature_flag_overrides",
  "feature_flags",
  "rate_limit_buckets",
  "social_media_objects",
].sort();

/**
 * Políticas `USING (true)` aceitas: metadados de documentos legais (sem texto
 * canônico nem dado pessoal). Qualquer outra precisa de justificativa e
 * revisão — por isso falha o harness.
 */
const PERMISSIVE_SELECT_ALLOWLIST = ["legal_documents"];

/** Funções que `anon` pode executar (somente leitura pública). */
const ANON_EXECUTE_ALLOWLIST = [
  "get_provider_schedule",
  "get_public_provider_discovery",
  "get_public_provider_followers",
  "get_public_social_author",
  "get_public_social_comments",
  "get_public_social_feed",
  "get_public_social_post",
  "get_social_follow_state",
  "is_public_feature_enabled",
].sort();

/** Funções que `authenticated` pode executar (ações da própria conta). */
const AUTHENTICATED_EXECUTE_ALLOWLIST = [
  ...ANON_EXECUTE_ALLOWLIST,
  "add_social_comment",
  "booking_counterparty_phone",
  "create_booking",
  "create_social_post",
  "create_social_report",
  "get_account_following",
  "get_my_social_posts",
  "get_my_social_provider",
  "get_my_social_reports",
  "get_pending_legal_documents",
  "get_preferred_mode",
  "has_current_legal_acceptances",
  "is_feature_enabled",
  "mark_all_notifications_read",
  "mark_notification_read",
  "normalize_discovery_key",
  "record_legal_acceptances",
  "remove_social_comment",
  "set_preferred_mode",
  "set_social_mute",
  "set_social_mute_for_provider",
  "set_social_post_status",
  "social_accounts_blocked",
  "social_follow_allowed",
  "social_post_is_engageable",
  "toggle_social_block",
  "toggle_social_block_for_provider",
  "toggle_social_follow",
  "toggle_social_reaction",
  "toggle_social_save",
  "transition_booking",
].sort();

let passed = 0;
let failed = 0;

function check(name, ok, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL ${name}${detail ? ` ${detail}` : ""}`);
  }
}

function unique(values) {
  return [...new Set(values)];
}

const databaseDir = path.join(os.tmpdir(), "marcou-rls-isolation-pg-data");
await rm(databaseDir, { recursive: true, force: true });

const postgres = new EmbeddedPostgres({
  databaseDir,
  user: "postgres",
  password: PASSWORD,
  port: PORT,
  persistent: false,
  autoRehydrateSymlinks: true,
});

await postgres.initialise();
await postgres.start();

const clients = new Set();
const admin = new Client({
  host: "127.0.0.1",
  port: PORT,
  user: "postgres",
  password: PASSWORD,
  database: "postgres",
});
await admin.connect();
await admin.query(`create database ${DATABASE}`);
for (const role of ["anon", "authenticated", "service_role"]) {
  await admin.query(`create role ${role} login password '${PASSWORD}'`);
}

const db = new Client({
  host: "127.0.0.1",
  port: PORT,
  user: "postgres",
  password: PASSWORD,
  database: DATABASE,
});
await db.connect();
await db.query(`
  create schema auth;
  create table auth.users (id uuid primary key);
  create or replace function auth.uid() returns uuid
    language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  grant usage on schema auth to anon, authenticated, service_role;
  alter role service_role bypassrls;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`);
await bootstrapStorageHarness(db);

const migrations = (await readdir(MIGRATION_DIRECTORY))
  .filter((name) => name.endsWith(".sql"))
  .sort();
for (const name of migrations) {
  await db.query(await readFile(path.join(MIGRATION_DIRECTORY, name), "utf8"));
}

async function connectAs(role) {
  const client = new Client({
    host: "127.0.0.1",
    port: PORT,
    user: role,
    password: PASSWORD,
    database: DATABASE,
  });
  await client.connect();
  clients.add(client);
  return client;
}

async function asUser(userId) {
  const client = await connectAs("authenticated");
  await client.query("select set_config('request.jwt.claim.sub', $1, false)", [userId]);
  return client;
}

async function attempt(client, sql, params = []) {
  try {
    const result = await client.query(sql, params);
    return { ok: true, rows: result.rows, rowCount: result.rowCount };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error), rows: [], rowCount: 0 };
  }
}

/**
 * Leitura sigilosa: negação por privilégio e resultado vazio são equivalentes
 * do ponto de vista do atacante — nenhum dado vaza em nenhum dos casos.
 */
async function expectInvisible(name, client, sql, params = []) {
  const outcome = await attempt(client, sql, params);
  check(
    name,
    !outcome.ok || outcome.rows.length === 0,
    outcome.ok ? `vazou ${outcome.rows.length} linha(s)` : "",
  );
}

async function expectVisible(name, client, sql, params = [], minimum = 1) {
  const outcome = await attempt(client, sql, params);
  check(
    name,
    outcome.ok && outcome.rows.length >= minimum,
    outcome.ok ? `viu ${outcome.rows.length} linha(s)` : outcome.error,
  );
}

async function expectWriteBlocked(name, client, sql, params = []) {
  const outcome = await attempt(client, sql, params);
  check(
    name,
    !outcome.ok || outcome.rowCount === 0,
    outcome.ok ? `afetou ${outcome.rowCount} linha(s)` : "",
  );
}

try {
  // ------------------------------------------------------------------ catálogo
  console.log("\n[catálogo: RLS e políticas]");

  const tables = (
    await db.query(`
      select c.relname as name, c.relrowsecurity as rls
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'p')
       order by 1
    `)
  ).rows;
  const withoutRls = tables.filter((table) => !table.rls).map((table) => table.name);
  check(
    "toda tabela base de public tem RLS ativa",
    withoutRls.length === 0,
    withoutRls.join(", "),
  );

  const views = (
    await db.query(`
      select c.relname as name, c.reloptions as options
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'v'
       order by 1
    `)
  ).rows;
  const nonInvokerViews = views
    .filter((view) => !(view.options ?? []).includes("security_invoker=true"))
    .map((view) => view.name);
  check(
    "toda view de public usa security_invoker (RLS do dono não vaza linhas)",
    nonInvokerViews.length === 0,
    nonInvokerViews.join(", "),
  );

  const policies = (
    await db.query(`
      select tablename, policyname, cmd, roles::text[] as roles, qual, with_check
        from pg_policies
       where schemaname = 'public'
       order by tablename, policyname
    `)
  ).rows;

  const WRITE_COMMANDS = new Set(["INSERT", "UPDATE", "DELETE", "ALL"]);
  const writeForEveryone = policies
    .filter(
      (policy) =>
        WRITE_COMMANDS.has(policy.cmd) &&
        (policy.roles.includes("public") || policy.roles.includes("anon")),
    )
    .map((policy) => `${policy.tablename}.${policy.policyname}`);
  check(
    "nenhuma política de escrita vale para public/anon",
    writeForEveryone.length === 0,
    writeForEveryone.join(", "),
  );

  // DELETE não usa WITH CHECK (só USING); INSERT/UPDATE/ALL precisam declarar.
  const writeWithoutCheck = policies
    .filter(
      (policy) =>
        ["INSERT", "UPDATE", "ALL"].includes(policy.cmd) && !policy.with_check,
    )
    .map((policy) => `${policy.tablename}.${policy.policyname}`);
  check(
    "toda política de escrita declara WITH CHECK",
    writeWithoutCheck.length === 0,
    writeWithoutCheck.join(", "),
  );

  const writeWithoutActor = policies
    .filter(
      (policy) =>
        WRITE_COMMANDS.has(policy.cmd) &&
        !String(`${policy.qual ?? ""} ${policy.with_check ?? ""}`).includes("auth.uid()"),
    )
    .map((policy) => `${policy.tablename}.${policy.policyname}`);
  check(
    "toda política de escrita deriva o ator de auth.uid()",
    writeWithoutActor.length === 0,
    writeWithoutActor.join(", "),
  );

  const publicReadTables = unique(
    policies
      .filter(
        (policy) =>
          policy.cmd === "SELECT" &&
          (policy.roles.includes("public") || policy.roles.includes("anon")),
      )
      .map((policy) => policy.tablename),
  ).sort();
  check(
    "leitura anônima só nas tabelas públicas allowlistadas",
    JSON.stringify(publicReadTables) === JSON.stringify(PUBLIC_READ_TABLES),
    `observado=${publicReadTables.join(",")} | esperado=${PUBLIC_READ_TABLES.join(",")}`,
  );

  const permissive = unique(
    policies
      .filter((policy) => String(policy.qual ?? "").trim() === "true")
      .map((policy) => policy.tablename),
  ).sort();
  check(
    "USING (true) só nos metadados legais documentados",
    JSON.stringify(permissive) === JSON.stringify(PERMISSIVE_SELECT_ALLOWLIST),
    `observado=${permissive.join(",")}`,
  );

  const internalWithPolicies = policies
    .filter((policy) => INTERNAL_ONLY_TABLES.includes(policy.tablename))
    .map((policy) => `${policy.tablename}.${policy.policyname}`);
  check(
    "tabelas internas não têm política (nega tudo por padrão)",
    internalWithPolicies.length === 0,
    internalWithPolicies.join(", "),
  );

  console.log("\n[catálogo: funções]");

  const functions = (
    await db.query(`
      select p.proname as name,
             pg_get_function_identity_arguments(p.oid) as args,
             p.prosecdef as definer,
             p.proconfig as config,
             has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_exec
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and not exists (
           select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e'
         )
       order by 1
    `)
  ).rows;

  const definerWithoutPath = functions
    .filter(
      (fn) =>
        fn.definer &&
        !(fn.config ?? []).some((entry) => String(entry).startsWith("search_path=")),
    )
    .map((fn) => `${fn.name}(${fn.args})`);
  check(
    "toda função SECURITY DEFINER fixa search_path",
    definerWithoutPath.length === 0,
    definerWithoutPath.join(", "),
  );

  const anonExecutable = unique(
    functions.filter((fn) => fn.anon_exec).map((fn) => fn.name),
  ).sort();
  check(
    "anon executa somente as funções públicas de leitura",
    JSON.stringify(anonExecutable) === JSON.stringify(ANON_EXECUTE_ALLOWLIST),
    `observado=${anonExecutable.join(",")} | esperado=${ANON_EXECUTE_ALLOWLIST.join(",")}`,
  );

  const authenticatedExecutable = unique(
    functions.filter((fn) => fn.authenticated_exec).map((fn) => fn.name),
  ).sort();
  check(
    "authenticated executa somente as RPCs previstas para a própria conta",
    JSON.stringify(authenticatedExecutable) ===
      JSON.stringify(AUTHENTICATED_EXECUTE_ALLOWLIST),
    `observado=${authenticatedExecutable.join(",")} | esperado=${AUTHENTICATED_EXECUTE_ALLOWLIST.join(",")}`,
  );

  console.log("\n[catálogo: Storage]");

  const storagePolicies = (
    await db.query(`
      select policyname, cmd, roles::text[] as roles, qual, with_check
        from pg_policies
       where schemaname = 'storage'
       order by policyname
    `)
  ).rows;
  const storageWritesForAnon = storagePolicies
    .filter(
      (policy) =>
        ["INSERT", "UPDATE", "DELETE", "ALL"].includes(policy.cmd) &&
        (policy.roles.includes("public") || policy.roles.includes("anon")),
    )
    .map((policy) => policy.policyname);
  check(
    "Storage não permite escrita de anon",
    storageWritesForAnon.length === 0,
    storageWritesForAnon.join(", "),
  );
  const storageWriteWithoutOwner = storagePolicies
    .filter(
      (policy) =>
        ["INSERT", "UPDATE", "DELETE", "ALL"].includes(policy.cmd) &&
        !String(`${policy.qual ?? ""} ${policy.with_check ?? ""}`).includes("auth.uid()"),
    )
    .map((policy) => policy.policyname);
  check(
    "toda escrita no Storage valida o dono via auth.uid()",
    storageWriteWithoutOwner.length === 0,
    storageWriteWithoutOwner.join(", "),
  );

  // --------------------------------------------------------------------- massa
  const ownerA = randomUUID();
  const ownerB = randomUUID();
  const ownerHidden = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();
  const outsider = randomUUID();

  for (const id of [ownerA, ownerB, ownerHidden, customerA, customerB, outsider]) {
    await db.query("insert into auth.users (id) values ($1)", [id]);
  }
  await db.query(
    `insert into public.profiles (id, display_name, phone)
     values ($1, 'Prestador A', '11988887777'),
            ($2, 'Prestador B', '11977776666'),
            ($3, 'Prestador oculto', '11966665555'),
            ($4, 'Cliente A', '11955554444'),
            ($5, 'Cliente B', '11944443333'),
            ($6, 'Usuário alheio', '11933332222')`,
    [ownerA, ownerB, ownerHidden, customerA, customerB, outsider],
  );

  const providerA = (
    await db.query(
      `insert into public.providers (owner_id, slug, display_name, timezone, is_published)
       values ($1, 'rls-a', 'Estúdio A', 'America/Sao_Paulo', true) returning id`,
      [ownerA],
    )
  ).rows[0].id;
  const providerB = (
    await db.query(
      `insert into public.providers (owner_id, slug, display_name, timezone, is_published)
       values ($1, 'rls-b', 'Estúdio B', 'America/Sao_Paulo', true) returning id`,
      [ownerB],
    )
  ).rows[0].id;
  const providerHidden = (
    await db.query(
      `insert into public.providers (owner_id, slug, display_name, timezone, is_published)
       values ($1, 'rls-hidden', 'Estúdio oculto', 'America/Sao_Paulo', false) returning id`,
      [ownerHidden],
    )
  ).rows[0].id;

  const serviceA = (
    await db.query(
      `insert into public.services (provider_id, name, duration_minutes, price_cents, deposit_cents, buffer_minutes)
       values ($1, 'Serviço A', 60, 9000, 1000, 0) returning id`,
      [providerA],
    )
  ).rows[0].id;
  const serviceB = (
    await db.query(
      `insert into public.services (provider_id, name, duration_minutes, price_cents, deposit_cents, buffer_minutes)
       values ($1, 'Serviço B', 60, 7000, 0, 0) returning id`,
      [providerB],
    )
  ).rows[0].id;
  const serviceBInactive = (
    await db.query(
      `insert into public.services (provider_id, name, duration_minutes, price_cents, deposit_cents, buffer_minutes, is_active)
       values ($1, 'Serviço B inativo', 30, 1000, 0, 0, false) returning id`,
      [providerB],
    )
  ).rows[0].id;

  for (const providerId of [providerA, providerB, providerHidden]) {
    await db.query(
      `insert into public.availability_rules (provider_id, day_of_week, starts_at, ends_at)
       select $1, day, '08:00', '20:00' from generate_series(0, 6) as day`,
      [providerId],
    );
  }
  const ruleB = (
    await db.query(
      `select id from public.availability_rules where provider_id = $1 order by day_of_week limit 1`,
      [providerB],
    )
  ).rows[0].id;

  const ownerAClient = await asUser(ownerA);
  const hiddenClient = await asUser(ownerHidden);
  const customerAClient = await asUser(customerA);
  const customerBClient = await asUser(customerB);
  const outsiderClient = await asUser(outsider);
  const anonClient = await connectAs("anon");
  const serviceRoleClient = await connectAs("service_role");

  const bookingA = (
    await attempt(
      customerAClient,
      `select * from public.create_booking($1, array[$2]::uuid[], $3::timestamptz, 'Cliente A', '11955554444', $4)`,
      ["rls-a", serviceA, "2030-01-07T12:00:00.000Z", `rls-a-${customerA}`],
    )
  ).rows[0];
  const bookingB = (
    await attempt(
      customerBClient,
      `select * from public.create_booking($1, array[$2]::uuid[], $3::timestamptz, 'Cliente B', '11944443333', $4)`,
      ["rls-b", serviceB, "2030-01-07T12:00:00.000Z", `rls-b-${customerB}`],
    )
  ).rows[0];
  check(
    "massa: reservas criadas nos dois tenants",
    Boolean(bookingA?.id) && Boolean(bookingB?.id),
    JSON.stringify({ bookingA, bookingB }),
  );

  await db.query(
    `insert into public.notifications (recipient_id, kind, title, body, event_key)
     values ($1, 'booking_created', 'Nova reserva', 'Reserva recebida', 'rls-owner-a'),
            ($2, 'booking_created', 'Nova reserva', 'Reserva recebida', 'rls-owner-b')`,
    [ownerA, ownerB],
  );
  const notificationA = (
    await db.query(
      `select id from public.notifications where recipient_id = $1 and event_key = 'rls-owner-a'`,
      [ownerA],
    )
  ).rows[0].id;
  const notificationB = (
    await db.query(
      `select id from public.notifications where recipient_id = $1 and event_key = 'rls-owner-b'`,
      [ownerB],
    )
  ).rows[0].id;

  await db.query(
    `insert into public.account_preferences (user_id, preferred_mode)
     values ($1, 'provider'), ($2, 'provider'), ($3, 'customer')`,
    [ownerA, ownerB, customerA],
  );
  await db.query(
    `insert into public.notification_preferences (user_id, event_type, channel, enabled)
     values ($1, 'booking.created', 'in_app', false),
            ($2, 'booking.created', 'in_app', false)`,
    [ownerA, ownerB],
  );
  await db.query(
    `insert into public.provider_service_areas
       (provider_id, state_code, city_name, precision)
     values ($1, 'SC', 'Itajaí', 'city'), ($2, 'SC', 'Balneário Camboriú', 'city')`,
    [providerA, providerB],
  );
  const suggestionA = (
    await db.query(
      `insert into public.service_category_suggestions
         (provider_id, proposed_name, rationale, submitted_by)
       values ($1, 'Categoria nova A', 'Sugestão do tenant A para teste', $2)
       returning id`,
      [providerA, ownerA],
    )
  ).rows[0].id;
  await db.query(
    `insert into public.service_category_suggestions
       (provider_id, proposed_name, rationale, submitted_by)
     values ($1, 'Categoria nova B', 'Sugestão do tenant B para teste', $2)`,
    [providerB, ownerB],
  );
  const legalDocument = (
    await db.query(
      `select id, document_key, version, content_sha256 from public.legal_documents limit 1`,
    )
  ).rows[0];
  await db.query(
    `insert into public.legal_acceptances
       (user_id, document_id, document_key, document_version, content_sha256)
     values ($1, $2, $3, $4, $5), ($6, $2, $3, $4, $5)`,
    [
      ownerA,
      legalDocument.id,
      legalDocument.document_key,
      legalDocument.version,
      legalDocument.content_sha256,
      ownerB,
    ],
  );
  const avatarObjectA = `providers/${providerA}/avatar/${randomUUID()}.jpg`;
  const avatarObjectB = `providers/${providerB}/avatar/${randomUUID()}.jpg`;
  await db.query(
    `insert into storage.objects (bucket_id, name, owner_id)
     values ('service-images', $1, $2), ('service-images', $3, $4)`,
    [avatarObjectA, ownerA, avatarObjectB, ownerB],
  );

  // ------------------------------------------------------------ anon / oculto
  console.log("\n[anon não enxerga dados privados]");
  await expectInvisible("anon não lê reservas", anonClient, "select * from public.bookings");
  await expectInvisible("anon não lê perfis", anonClient, "select * from public.profiles");
  await expectInvisible(
    "anon não lê notificações",
    anonClient,
    "select * from public.notifications",
  );
  await expectInvisible(
    "anon não lê booking_services",
    anonClient,
    "select * from public.booking_services",
  );
  await expectInvisible(
    "anon não lê preferências de navegação",
    anonClient,
    "select * from public.account_preferences",
  );
  await expectInvisible(
    "anon não lê áreas de atendimento",
    anonClient,
    "select * from public.provider_service_areas",
  );
  await expectInvisible(
    "anon não lê aceites legais",
    anonClient,
    "select * from public.legal_acceptances",
  );
  await expectInvisible(
    "anon não lê prestador não publicado",
    anonClient,
    "select * from public.providers where id = $1",
    [providerHidden],
  );
  await expectInvisible(
    "anon não lê serviço inativo",
    anonClient,
    "select * from public.services where id = $1",
    [serviceBInactive],
  );
  await expectVisible(
    "anon lê os dois prestadores publicados",
    anonClient,
    "select * from public.providers where id = any($1::uuid[])",
    [[providerA, providerB]],
    2,
  );
  await expectInvisible(
    "anon não escreve reserva direto (RPC exige authenticated)",
    anonClient,
    `insert into public.bookings (provider_id, customer_id, service_id, starts_at, ends_at, occupied_until, timezone, service_name_snapshot, duration_minutes_snapshot, price_cents_snapshot, deposit_cents_snapshot, buffer_minutes_snapshot, customer_name, customer_phone)
     values ($1, $2, $3, now() + interval '1 day', now() + interval '1 day 1 hour', now() + interval '1 day 1 hour', 'America/Sao_Paulo', 'x', 30, 0, 0, 0, 'x', '11999999999')`,
    [providerA, customerA, serviceA],
  );

  // ------------------------------------------------------------- tenant A × B
  console.log("\n[tenant A não alcança o tenant B]");

  await expectWriteBlocked(
    "A não atualiza serviço de B",
    ownerAClient,
    "update public.services set name = 'invadido' where id = $1",
    [serviceB],
  );
  await expectWriteBlocked(
    "A não apaga serviço de B",
    ownerAClient,
    "delete from public.services where id = $1",
    [serviceB],
  );
  const insertServiceIntoB = await attempt(
    ownerAClient,
    `insert into public.services (provider_id, name, duration_minutes, price_cents, deposit_cents, buffer_minutes)
     values ($1, 'Serviço plantado', 30, 100, 0, 0) returning id`,
    [providerB],
  );
  check("A não cria serviço no prestador de B", !insertServiceIntoB.ok, insertServiceIntoB.error ?? "inserção aceita");

  await expectWriteBlocked(
    "A não altera regra de disponibilidade de B",
    ownerAClient,
    "update public.availability_rules set starts_at = '00:00' where id = $1",
    [ruleB],
  );
  await expectWriteBlocked(
    "A não apaga regra de disponibilidade de B",
    ownerAClient,
    "delete from public.availability_rules where id = $1",
    [ruleB],
  );
  const insertRuleIntoB = await attempt(
    ownerAClient,
    `insert into public.availability_rules (provider_id, day_of_week, starts_at, ends_at)
     values ($1, 1, '00:00', '23:59')`,
    [providerB],
  );
  check("A não cria disponibilidade no prestador de B", !insertRuleIntoB.ok, insertRuleIntoB.error ?? "inserção aceita");

  await expectWriteBlocked(
    "A não atualiza o prestador de B",
    ownerAClient,
    "update public.providers set display_name = 'invadido' where id = $1",
    [providerB],
  );
  const insertProviderForB = await attempt(
    ownerAClient,
    `insert into public.providers (owner_id, slug, display_name, timezone)
     values ($1, 'rls-planted', 'Plantado', 'America/Sao_Paulo')`,
    [ownerB],
  );
  check("A não cria prestador em nome de B", !insertProviderForB.ok, insertProviderForB.error ?? "inserção aceita");

  await expectWriteBlocked(
    "A não altera área de atendimento de B",
    ownerAClient,
    "update public.provider_service_areas set city_name = 'Outra' where provider_id = $1",
    [providerB],
  );
  const insertAreaForB = await attempt(
    ownerAClient,
    `insert into public.provider_service_areas (provider_id, state_code, city_name, precision)
     values ($1, 'SC', 'Joinville', 'city')`,
    [providerB],
  );
  check("A não cria área de atendimento para B", !insertAreaForB.ok, insertAreaForB.error ?? "inserção aceita");
  await expectInvisible(
    "A não lê área de atendimento de B",
    ownerAClient,
    "select * from public.provider_service_areas where provider_id = $1",
    [providerB],
  );

  await expectInvisible(
    "A não lê sugestão de categoria de B",
    ownerAClient,
    "select * from public.service_category_suggestions where id <> $1",
    [suggestionA],
  );
  const insertSuggestionForB = await attempt(
    ownerAClient,
    `insert into public.service_category_suggestions
       (provider_id, proposed_name, rationale, submitted_by)
     values ($1, 'Categoria plantada', 'Sugestão plantada no tenant B', $2)`,
    [providerB, ownerB],
  );
  check("A não sugere categoria em nome de B", !insertSuggestionForB.ok, insertSuggestionForB.error ?? "inserção aceita");

  await expectInvisible(
    "A não lê preferências de notificação de B",
    ownerAClient,
    "select * from public.notification_preferences where user_id = $1",
    [ownerB],
  );
  const insertPreferenceForB = await attempt(
    ownerAClient,
    `insert into public.notification_preferences (user_id, event_type, channel, enabled)
     values ($1, 'booking.reminder', 'email', true)`,
    [ownerB],
  );
  check("A não grava preferência de notificação de B", !insertPreferenceForB.ok, insertPreferenceForB.error ?? "inserção aceita");

  await expectInvisible(
    "A não lê preferência de navegação de B",
    ownerAClient,
    "select * from public.account_preferences where user_id = $1",
    [ownerB],
  );
  const insertOwnPreference = await attempt(
    ownerAClient,
    "insert into public.account_preferences (user_id, preferred_mode) values ($1, 'customer')",
    [ownerA],
  );
  check("preferência de navegação só muda por RPC (sem INSERT direto)", !insertOwnPreference.ok, insertOwnPreference.error ?? "inserção aceita");

  await expectInvisible(
    "A não lê aceite legal de B",
    ownerAClient,
    "select * from public.legal_acceptances where user_id = $1",
    [ownerB],
  );
  const insertOwnAcceptance = await attempt(
    ownerAClient,
    `insert into public.legal_acceptances
       (user_id, document_id, document_key, document_version, content_sha256)
     values ($1, $2, $3, $4, $5)`,
    [
      ownerA,
      legalDocument.id,
      legalDocument.document_key,
      legalDocument.version,
      legalDocument.content_sha256,
    ],
  );
  check("aceite legal só é gravado por RPC", !insertOwnAcceptance.ok, insertOwnAcceptance.error ?? "inserção aceita");

  await expectInvisible(
    "A não lê notificação de B",
    ownerAClient,
    "select * from public.notifications where id = $1",
    [notificationB],
  );
  await expectWriteBlocked(
    "A não marca notificação de B como lida",
    ownerAClient,
    "update public.notifications set is_read = true where id = $1",
    [notificationB],
  );

  await expectVisible(
    "A lê o catálogo público de B (páginas de reserva)",
    ownerAClient,
    "select * from public.services where id = $1",
    [serviceB],
  );
  await expectInvisible(
    "A não lê serviço inativo de B",
    ownerAClient,
    "select * from public.services where id = $1",
    [serviceBInactive],
  );
  await expectInvisible(
    "A não lê prestador oculto de terceiros",
    ownerAClient,
    "select * from public.providers where id = $1",
    [providerHidden],
  );
  await expectVisible(
    "o dono lê o próprio prestador oculto",
    hiddenClient,
    "select * from public.providers where id = $1",
    [providerHidden],
  );

  // --------------------------------------------------------- reservas/eventos
  console.log("\n[reservas e eventos isolados por participação]");

  await expectInvisible(
    "A não lê a reserva do cliente no tenant B",
    ownerAClient,
    "select * from public.bookings where id = $1",
    [bookingB.id],
  );
  await expectInvisible(
    "o cliente A não lê a reserva do cliente B",
    customerAClient,
    "select * from public.bookings where id = $1",
    [bookingB.id],
  );
  await expectInvisible(
    "o cliente B não lê a reserva do cliente A",
    customerBClient,
    "select * from public.bookings where id = $1",
    [bookingA.id],
  );
  await expectInvisible(
    "o usuário alheio não lê nenhuma reserva",
    outsiderClient,
    "select * from public.bookings where id = any($1::uuid[])",
    [[bookingA.id, bookingB.id]],
  );
  await expectVisible(
    "o cliente A lê a própria reserva",
    customerAClient,
    "select * from public.bookings where id = $1",
    [bookingA.id],
  );
  await expectVisible(
    "o prestador A lê a reserva do próprio estabelecimento",
    ownerAClient,
    "select * from public.bookings where id = $1",
    [bookingA.id],
  );

  await expectInvisible(
    "A não lê os itens da reserva do tenant B",
    ownerAClient,
    "select * from public.booking_services where booking_id = $1",
    [bookingB.id],
  );
  await expectVisible(
    "o cliente B lê os itens da própria reserva",
    customerBClient,
    "select * from public.booking_services where booking_id = $1",
    [bookingB.id],
  );
  await expectInvisible(
    "o usuário alheio não lê eventos de reserva",
    outsiderClient,
    "select * from public.booking_events where booking_id = any($1::uuid[])",
    [[bookingA.id, bookingB.id]],
  );
  await expectVisible(
    "o cliente A lê os eventos da própria reserva",
    customerAClient,
    "select * from public.booking_events where booking_id = $1",
    [bookingA.id],
  );
  await expectInvisible(
    "anon não lê eventos de reserva",
    anonClient,
    "select * from public.booking_events",
  );

  console.log("\n[RPCs: autorização derivada do ator]");

  const readOtherNotification = await attempt(
    ownerAClient,
    "select public.mark_notification_read($1)",
    [notificationB],
  );
  check(
    "A não marca como lida a notificação de B",
    !readOtherNotification.ok && /notification_not_found/.test(readOtherNotification.error),
    readOtherNotification.ok ? "RPC aceitou" : readOtherNotification.error,
  );
  const notificationBState = (
    await db.query("select is_read from public.notifications where id = $1", [notificationB])
  ).rows[0];
  check("a notificação de B continua não lida", notificationBState?.is_read === false);

  const readOwnNotification = await attempt(
    ownerAClient,
    "select public.mark_notification_read($1)",
    [notificationA],
  );
  check("A marca a própria notificação como lida", readOwnNotification.ok, readOwnNotification.error ?? "");

  const phoneAsOutsider = await attempt(
    outsiderClient,
    "select public.booking_counterparty_phone($1) as phone",
    [bookingA.id],
  );
  check(
    "usuário alheio não obtém telefone da contraparte",
    phoneAsOutsider.ok && phoneAsOutsider.rows[0].phone === null,
    JSON.stringify(phoneAsOutsider.rows?.[0] ?? phoneAsOutsider.error),
  );
  const phoneAsCustomer = await attempt(
    customerAClient,
    "select public.booking_counterparty_phone($1) as phone",
    [bookingA.id],
  );
  check(
    "cliente recebe o telefone do prestador",
    phoneAsCustomer.ok && phoneAsCustomer.rows[0].phone === "11988887777",
    JSON.stringify(phoneAsCustomer.rows?.[0] ?? phoneAsCustomer.error),
  );
  const phoneAsOwner = await attempt(
    ownerAClient,
    "select public.booking_counterparty_phone($1) as phone",
    [bookingA.id],
  );
  check(
    "prestador recebe o telefone do cliente",
    phoneAsOwner.ok && phoneAsOwner.rows[0].phone === "11955554444",
    JSON.stringify(phoneAsOwner.rows?.[0] ?? phoneAsOwner.error),
  );

  const crossTenantTransition = await attempt(
    ownerAClient,
    "select public.transition_booking($1, 'cancel', $2)",
    [bookingB.id, `rls-cross-${randomUUID()}`],
  );
  check(
    "A não transiciona reserva do tenant B",
    !crossTenantTransition.ok && /forbidden/.test(crossTenantTransition.error),
    crossTenantTransition.ok ? "transição aceita" : crossTenantTransition.error,
  );

  const anonCreateBooking = await attempt(
    anonClient,
    `select public.create_booking('rls-a', array[$1]::uuid[], $2::timestamptz, 'Anônimo', '11999999999', 'rls-anon')`,
    [serviceA, "2030-01-08T12:00:00.000Z"],
  );
  check(
    "anon não cria reserva",
    !anonCreateBooking.ok && /permission denied/.test(anonCreateBooking.error),
    anonCreateBooking.ok ? "reserva criada" : anonCreateBooking.error,
  );

  const setModeA = await attempt(ownerAClient, "select public.set_preferred_mode('customer')");
  check("set_preferred_mode grava apenas o próprio usuário", setModeA.ok, setModeA.error ?? "");
  const modeA = await db.query(
    "select preferred_mode from public.account_preferences where user_id = $1",
    [ownerA],
  );
  const modeB = await db.query(
    "select preferred_mode from public.account_preferences where user_id = $1",
    [ownerB],
  );
  check(
    "a preferência de B não é afetada pela chamada de A",
    modeA.rows[0]?.preferred_mode === "customer" && modeB.rows[0]?.preferred_mode === "provider",
    JSON.stringify({ modeA: modeA.rows[0], modeB: modeB.rows[0] }),
  );
  const modeAsCustomerB = await attempt(customerBClient, "select public.get_preferred_mode() as mode");
  check(
    "get_preferred_mode de um cliente sem prestador retorna customer",
    modeAsCustomerB.ok && modeAsCustomerB.rows[0].mode === "customer",
    JSON.stringify(modeAsCustomerB.rows?.[0] ?? modeAsCustomerB.error),
  );

  console.log("\n[service_role: acesso operacional]");

  await expectVisible(
    "service_role lê reservas dos dois tenants",
    serviceRoleClient,
    "select * from public.bookings where id = any($1::uuid[])",
    [[bookingA.id, bookingB.id]],
    2,
  );
  await expectVisible(
    "service_role lê notificações dos dois tenants",
    serviceRoleClient,
    "select * from public.notifications where id = any($1::uuid[])",
    [[notificationA, notificationB]],
    2,
  );
  await serviceRoleClient.query(
    "select * from public.consume_rate_limit('rls.audit', $1, 5, 60)",
    ["0".repeat(64)],
  );
  await expectVisible(
    "service_role lê os contadores de rate limiting",
    serviceRoleClient,
    "select * from public.rate_limit_buckets where bucket = 'rls.audit'",
    [],
    1,
  );

  console.log("\n[Storage: escrita restrita ao próprio caminho]");

  await expectVisible(
    "anon lê imagens do bucket público",
    anonClient,
    "select * from storage.objects where name = $1",
    [avatarObjectA],
  );
  const anonStorageWrite = await attempt(
    anonClient,
    `insert into storage.objects (bucket_id, name) values ('service-images', $1)`,
    [`providers/${providerA}/avatar/${randomUUID()}.png`],
  );
  check("anon não escreve no Storage", !anonStorageWrite.ok, anonStorageWrite.error ?? "escrita aceita");

  const ownAvatarWrite = await attempt(
    ownerAClient,
    `insert into storage.objects (bucket_id, name) values ('service-images', $1) returning name`,
    [`providers/${providerA}/avatar/${randomUUID()}.png`],
  );
  check("dono grava avatar no próprio caminho", ownAvatarWrite.ok, ownAvatarWrite.error ?? "");

  const crossTenantAvatar = await attempt(
    ownerAClient,
    `insert into storage.objects (bucket_id, name) values ('service-images', $1) returning name`,
    [`providers/${providerB}/avatar/${randomUUID()}.png`],
  );
  check(
    "A não grava avatar no caminho de B",
    !crossTenantAvatar.ok,
    crossTenantAvatar.ok ? "escrita aceita" : crossTenantAvatar.error,
  );

  const crossTenantServiceImage = await attempt(
    ownerAClient,
    `insert into storage.objects (bucket_id, name) values ('service-images', $1) returning name`,
    [`providers/${providerB}/services/${serviceB}/${randomUUID()}.png`],
  );
  check(
    "A não grava imagem de serviço do tenant B",
    !crossTenantServiceImage.ok,
    crossTenantServiceImage.ok ? "escrita aceita" : crossTenantServiceImage.error,
  );

  const pathEscape = await attempt(
    ownerAClient,
    `insert into storage.objects (bucket_id, name) values ('service-images', $1) returning name`,
    [`providers/../providers/${providerB}/avatar/${randomUUID()}.png`],
  );
  check("caminho com escape não é aceito", !pathEscape.ok, pathEscape.ok ? "escrita aceita" : pathEscape.error);
} finally {
  for (const client of clients) {
    await client.end().catch(() => undefined);
  }
  await db.end().catch(() => undefined);
  await admin.end().catch(() => undefined);
  await postgres.stop().catch(() => undefined);
}

console.log(`\nresultado: ${passed} verificações ok, ${failed} falhas`);
process.exitCode = failed === 0 ? 0 : 1;
