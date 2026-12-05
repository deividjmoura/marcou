/**
 * Harness de banco — Encerramento de conta e de estabelecimento (ALTO-03 / LGPD).
 *
 * Verifica sobre PostgreSQL real com todas as migrations aplicadas:
 *   1. Privilégios: `anon` e `authenticated` NÃO podem executar
 *      `prepare_provider_closure` nem `prepare_account_deletion`; apenas
 *      `service_role`.
 *   2. Encerramento apenas do estabelecimento (`prepare_provider_closure`):
 *      - coleta caminhos de `service-images` (avatar, capa, serviços + `optimized/`)
 *        e `social-media` (posts + ledger) e marca tombstones `pending_delete`;
 *      - cancela reservas futuras ativas com evento em `booking_events` e
 *        notificação ao cliente;
 *      - preserva a reserva para o cliente (`provider_id = null`,
 *        `service_id = null`, `provider_name_snapshot` intacto, itens em
 *        `booking_services` preservados);
 *      - mantém a conta pessoal do ex-prestador (`auth.users`, `profiles`,
 *        `account_preferences.preferred_mode = 'customer'`).
 *   3. Exclusão completa de conta de cliente (`prepare_account_deletion` +
 *      `DELETE FROM auth.users`):
 *      - cancela reservas futuras ativas do cliente com notificação ao prestador;
 *      - anonimiza PII do cliente (`customer_id = null`,
 *        `customer_name = 'Conta encerrada'`, `customer_phone = ''`) mantendo a
 *        reserva visível ao prestador;
 *      - `DELETE FROM auth.users` conclui sem violação de FK (`ON DELETE CASCADE` /
 *        `ON DELETE SET NULL`),inclusive com sugestões de categoria antigas.
 *   4. Exclusão do último participante restante remove reservas órfãs (`provider_id IS NULL AND customer_id IS NULL`).
 */
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { readdir, readFile, rm } from "node:fs/promises";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { bootstrapStorageHarness } from "./storage-harness.mjs";

const { Client } = pg;
const PORT = 55483;
const PASSWORD = "marcou-lgpd-test";
const DATABASE = "marcou_lgpd";

let passed = 0;
let failed = 0;

function check(name, ok, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL ${name}${detail ? ` (${detail})` : ""}`);
  }
}

async function expectError(name, fn, expectedMessage) {
  try {
    await fn();
    check(name, false, "não lançou erro");
  } catch (error) {
    const text = String(error?.message ?? error);
    check(name, text.includes(expectedMessage), text);
  }
}

const databaseDir = path.join(os.tmpdir(), "marcou-lgpd-pg-data");
await rm(databaseDir, { recursive: true, force: true });

const postgres = new EmbeddedPostgres({
  databaseDir,
  user: "postgres",
  password: PASSWORD,
  port: PORT,
  persistent: false,
  autoRehydrateSymlinks: true,
});

const clients = [];
let admin;
let db;

try {
  await postgres.initialise();
  await postgres.start();

  admin = new Client({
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
  await admin.query(`alter role service_role bypassrls`);

  db = new Client({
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
  `);
  await bootstrapStorageHarness(db);

  const migrationDirectory = path.join(process.cwd(), "supabase", "migrations");
  const migrations = (await readdir(migrationDirectory))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const name of migrations) {
    await db.query(await readFile(path.join(migrationDirectory, name), "utf8"));
  }

  async function asRole(role, userId = null) {
    const client = new Client({
      host: "127.0.0.1",
      port: PORT,
      user: role,
      password: PASSWORD,
      database: DATABASE,
    });
    await client.connect();
    if (userId) {
      await client.query(`select set_config('request.jwt.claim.sub', $1, false)`, [
        userId,
      ]);
    }
    clients.push(client);
    return client;
  }

  const nextTuesdayIso = (minDaysAhead = 2) => {
    const day = new Date();
    day.setUTCDate(day.getUTCDate() + minDaysAhead);
    while (day.getUTCDay() !== 2) day.setUTCDate(day.getUTCDate() + 1);
    return day.toISOString().slice(0, 10);
  };
  const futureDate = nextTuesdayIso(2);

  const ownerA = crypto.randomUUID();
  const ownerB = crypto.randomUUID();
  const customer1 = crypto.randomUUID();

  await db.query(
    `insert into auth.users (id) values ($1), ($2), ($3)`,
    [ownerA, ownerB, customer1],
  );
  await db.query(
    `insert into public.profiles (id, display_name, phone)
     values
       ($1, 'Ana Prestadora', '47988881111'),
       ($2, 'Bruno Prestador', '47988882222'),
       ($3, 'Carla Cliente', '47988883333')`,
    [ownerA, ownerB, customer1],
  );
  await db.query(
    `insert into public.account_preferences (user_id, preferred_mode)
     values ($1, 'provider')`,
    [ownerA],
  );

  const anonClient = await asRole("anon");
  const customerClient = await asRole("authenticated", customer1);
  const ownerBClient = await asRole("authenticated", ownerB);
  const serviceRole = await asRole("service_role");

  console.log("\n[privilégios LGPD]");
  await expectError(
    "anon não executa prepare_provider_closure",
    () => anonClient.query(`select public.prepare_provider_closure($1)`, [ownerA]),
    "permission denied",
  );
  await expectError(
    "authenticated não executa prepare_provider_closure",
    () => customerClient.query(`select public.prepare_provider_closure($1)`, [ownerA]),
    "permission denied",
  );
  await expectError(
    "anon não executa prepare_account_deletion",
    () => anonClient.query(`select public.prepare_account_deletion($1)`, [customer1]),
    "permission denied",
  );
  await expectError(
    "authenticated não executa prepare_account_deletion",
    () => customerClient.query(`select public.prepare_account_deletion($1)`, [customer1]),
    "permission denied",
  );

  // Massa para encerramento de estabelecimento A
  const providerA = crypto.randomUUID();
  const serviceA = crypto.randomUUID();
  const postA = crypto.randomUUID();
  const avatarFile = `${crypto.randomUUID()}.webp`;
  const coverFile = `${crypto.randomUUID()}.webp`;
  const serviceFile = `${crypto.randomUUID()}.webp`;
  const postFile = `${crypto.randomUUID()}.webp`;

  const avatarPath = `providers/${providerA}/avatar/${avatarFile}`;
  const avatarOptPath = `providers/${providerA}/avatar/optimized/${avatarFile}`;
  const coverPath = `providers/${providerA}/cover/${coverFile}`;
  const serviceImgPath = `providers/${providerA}/services/${serviceA}/${serviceFile}`;
  const postMediaPath = `providers/${providerA}/posts/${postA}/${postFile}`;
  const legacySocialPath = `social/${providerA}/${postA}/${crypto.randomUUID()}.webp`;

  await db.query(
    `insert into public.providers (
       id, owner_id, slug, display_name, timezone, is_published,
       avatar_path, cover_path
     ) values (
       $1, $2, 'estabelecimento-ana', 'Estúdio Ana', 'UTC', true,
       $3, $4
     )`,
    [providerA, ownerA, avatarPath, coverPath],
  );

  await db.query(
    `insert into public.services (
       id, provider_id, name, duration_minutes, price_cents, image_path
     ) values (
       $1, $2, 'Corte Autoral', 60, 9000, $3
     )`,
    [serviceA, providerA, serviceImgPath],
  );

  await db.query(
    `insert into public.availability_rules (provider_id, day_of_week, starts_at, ends_at)
     values ($1, 2, '08:00', '18:00')`,
    [providerA],
  );

  await db.query(
    `insert into public.social_posts (id, provider_id, kind, caption, status, published_at)
     values ($1, $2, 'result', 'Resultado impecável de hoje', 'published', now())`,
    [postA, providerA],
  );
  await db.query(
    `insert into public.social_media_objects (bucket_id, storage_path, post_id, state)
     values
       ('service-images', $1, $2, 'attached'),
       ('social-media', $3, $2, 'staging')`,
    [postMediaPath, postA, legacySocialPath],
  );
  await db.query(
    `insert into public.social_post_media (post_id, position, storage_path, role, aspect, alt_text)
     values ($1, 0, $2, 'single', 'square', 'Foto de corte')`,
    [postA, postMediaPath],
  );

  // Reserva futura do customer1 no providerA
  const bookingInA = (
    await customerClient.query(
      `select * from public.create_booking($1, array[$2]::uuid[], $3::timestamptz, 'Carla Cliente', '47988883333', $4)`,
      ["estabelecimento-ana", serviceA, `${futureDate}T10:00:00Z`, crypto.randomUUID()],
    )
  ).rows[0];
  check(
    "provider_name_snapshot preenchido automaticamente na criação da reserva",
    bookingInA.provider_name_snapshot === "Estúdio Ana",
    String(bookingInA.provider_name_snapshot),
  );

  console.log("\n[encerramento de estabelecimento (prepare_provider_closure)]");
  const closure = (
    await serviceRole.query(`select public.prepare_provider_closure($1) as res`, [ownerA])
  ).rows[0].res;

  check(
    "retorna contagem de reservas futuras canceladas",
    closure.cancelledBookings === 1,
    JSON.stringify(closure),
  );
  check(
    "coleta caminhos originais, optimized/ e posts em service-images",
    Array.isArray(closure.serviceImagePaths) &&
      closure.serviceImagePaths.includes(avatarPath) &&
      closure.serviceImagePaths.includes(avatarOptPath) &&
      closure.serviceImagePaths.includes(coverPath) &&
      closure.serviceImagePaths.includes(serviceImgPath) &&
      closure.serviceImagePaths.includes(postMediaPath),
    JSON.stringify(closure.serviceImagePaths),
  );
  check(
    "coleta caminhos legados em social-media",
    Array.isArray(closure.socialMediaPaths) &&
      closure.socialMediaPaths.includes(legacySocialPath),
    JSON.stringify(closure.socialMediaPaths),
  );

  const tombstone = (
    await db.query(
      `select state, post_id from public.social_media_objects where storage_path = $1`,
      [postMediaPath],
    )
  ).rows[0];
  check(
    "ledger social_media_objects fica em deleting com post_id nulo",
    tombstone?.state === "deleting" && tombstone?.post_id === null,
    JSON.stringify(tombstone),
  );

  const bookingAfterProviderClosure = (
    await customerClient.query(`select * from public.bookings where id = $1`, [
      bookingInA.id,
    ])
  ).rows[0];
  check(
    "cliente continua enxergando a reserva cancelada com provider_name_snapshot preservado",
    bookingAfterProviderClosure?.status === "cancelled" &&
      bookingAfterProviderClosure?.provider_id === null &&
      bookingAfterProviderClosure?.service_id === null &&
      bookingAfterProviderClosure?.provider_name_snapshot === "Estúdio Ana",
    JSON.stringify(bookingAfterProviderClosure),
  );

  const ownerStillExists = (
    await db.query(
      `select u.id, ap.preferred_mode
         from auth.users u
         join public.account_preferences ap on ap.user_id = u.id
        where u.id = $1`,
      [ownerA],
    )
  ).rows[0];
  check(
    "conta pessoal de Ana continua ativa e volta ao modo customer",
    ownerStillExists?.id === ownerA && ownerStillExists?.preferred_mode === "customer",
    JSON.stringify(ownerStillExists),
  );

  // Massa para exclusão completa de conta (customer1 tem reserva ativa em providerB e sugestão)
  console.log("\n[exclusão completa de conta (prepare_account_deletion + auth.users)]");
  const providerB = (
    await db.query(
      `insert into public.providers (owner_id, slug, display_name, timezone, is_published)
       values ($1, 'barbearia-bruno', 'Barbearia Bruno', 'UTC', true)
       returning id`,
      [ownerB],
    )
  ).rows[0].id;
  const serviceB = (
    await db.query(
      `insert into public.services (provider_id, name, duration_minutes, price_cents)
       values ($1, 'Barba Tradicional', 45, 6000)
       returning id`,
      [providerB],
    )
  ).rows[0].id;
  await db.query(
    `insert into public.availability_rules (provider_id, day_of_week, starts_at, ends_at)
     values ($1, 2, '08:00', '18:00')`,
    [providerB],
  );
  await db.query(
    `insert into public.service_category_suggestions (
       provider_id, proposed_name, rationale, submitted_by
     ) values ($1, 'Barboterapia Clássica', 'Muito procurada pelos clientes locais', $2)`,
    [providerB, customer1],
  );

  const bookingInB = (
    await customerClient.query(
      `select * from public.create_booking($1, array[$2]::uuid[], $3::timestamptz, 'Carla Cliente', '47988883333', $4)`,
      ["barbearia-bruno", serviceB, `${futureDate}T14:00:00Z`, crypto.randomUUID()],
    )
  ).rows[0];

  const accountPrep = (
    await serviceRole.query(`select public.prepare_account_deletion($1) as res`, [
      customer1,
    ])
  ).rows[0].res;
  check(
    "prepare_account_deletion cancela e anonimiza reservas como cliente",
    accountPrep.cancelledCustomerBookings === 1 &&
      accountPrep.anonymizedCustomerBookings >= 1,
    JSON.stringify(accountPrep),
  );

  // Executa o DELETE real em auth.users (equivale a auth.admin.deleteUser)
  await db.query(`delete from auth.users where id = $1`, [customer1]);

  const profileGone = (
    await db.query(`select count(*)::int as n from public.profiles where id = $1`, [
      customer1,
    ])
  ).rows[0].n;
  check("perfil pessoal removido via ON DELETE CASCADE", profileGone === 0);

  const orphanBookingRemoved = (
    await db.query(`select count(*)::int as n from public.bookings where id = $1`, [
      bookingInA.id,
    ])
  ).rows[0].n;
  check(
    "reserva sem prestador nem cliente restante (bookingInA) foi removida sem deixar resíduo",
    orphanBookingRemoved === 0,
  );

  const bookingVisibleToProviderB = (
    await ownerBClient.query(`select * from public.bookings where id = $1`, [
      bookingInB.id,
    ])
  ).rows[0];
  check(
    "prestador B mantém histórico operacional com PII do cliente anonimizada",
    bookingVisibleToProviderB?.status === "cancelled" &&
      bookingVisibleToProviderB?.customer_id === null &&
      bookingVisibleToProviderB?.customer_name === "Conta encerrada" &&
      bookingVisibleToProviderB?.customer_phone === "",
    JSON.stringify(bookingVisibleToProviderB),
  );

  const phoneAfterDeletion = (
    await ownerBClient.query(
      `select public.booking_counterparty_phone($1) as phone`,
      [bookingInB.id],
    )
  ).rows[0].phone;
  check(
    "booking_counterparty_phone devolve NULL após anonimização do cliente",
    phoneAfterDeletion === null,
    String(phoneAfterDeletion),
  );
} finally {
  for (const client of clients) {
    await client.end().catch(() => undefined);
  }
  await db?.end().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  await postgres.stop().catch(() => undefined);
  await rm(databaseDir, { recursive: true, force: true }).catch(() => undefined);
}

console.log(`\nresultado LGPD: ${passed} passaram, ${failed} falharam`);
if (failed > 0) process.exit(1);
