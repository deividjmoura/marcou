/**
 * G2/D9 — verificação do rate limiting no PostgreSQL (janela fixa, atômico).
 *
 * Cobre o contrato que o servidor Next consome:
 *   - contador atômico sob concorrência (sem perder incrementos);
 *   - limite exato por (bucket, sujeito, janela) e isolamento entre buckets;
 *   - rotação de janela e Retry-After coerentes;
 *   - validação fail-fast de parâmetros inválidos;
 *   - poda idempotente de janelas antigas;
 *   - privilégios: anon/authenticated não leem, não escrevem e não executam;
 *     apenas service_role (servidor) acessa.
 *
 * Uso: node scripts/rate-limit-check.mjs
 */
import os from "node:os";
import path from "node:path";
import { readdir, readFile, rm } from "node:fs/promises";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { bootstrapStorageHarness } from "./storage-harness.mjs";

const { Client } = pg;
const PORT = 55465;
const PASSWORD = "marcou-rate-limit";
const DATABASE = "marcou_rate_limit";
const MIGRATION_DIRECTORY = path.join(process.cwd(), "supabase", "migrations");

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

async function expectError(name, fn, messagePart) {
  try {
    await fn();
    check(name, false, "(não lançou erro)");
  } catch (error) {
    const text = String(error?.message ?? error);
    check(name, text.includes(messagePart), `esperava "${messagePart}", obteve "${text}"`);
  }
}

// Hash determinístico de teste (64 hex) — o banco não sabe como foi gerado.
async function subjectHash(label) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`rate-limit-check:${label}`),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

const databaseDir = path.join(os.tmpdir(), "marcou-rate-limit-pg-data");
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

for (const name of (await readdir(MIGRATION_DIRECTORY)).filter((file) => file.endsWith(".sql")).sort()) {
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

async function attempt(client, sql, params = []) {
  try {
    return { ok: true, rows: (await client.query(sql, params)).rows };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}

try {
  console.log("\n[catálogo]");
  const table = (
    await db.query(`
      select c.relrowsecurity as rls
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'rate_limit_buckets'
    `)
  ).rows[0];
  check("tabela rate_limit_buckets existe com RLS ativa", Boolean(table?.rls));

  const policies = (
    await db.query(`
      select policyname from pg_policies
       where schemaname = 'public' and tablename = 'rate_limit_buckets'
    `)
  ).rows;
  check(
    "rate_limit_buckets não tem política alguma (nega por padrão)",
    policies.length === 0,
    policies.map((row) => row.policyname).join(", "),
  );

  const definer = (
    await db.query(`
      select p.proname as name, p.proconfig as config
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname in ('consume_rate_limit', 'prune_rate_limit_buckets')
    `)
  ).rows;
  check(
    "RPCs de rate limiting são SECURITY DEFINER com search_path fixo",
    definer.length === 2 &&
      definer.every((row) =>
        (row.config ?? []).some((entry) => String(entry).startsWith("search_path=")),
      ),
    JSON.stringify(definer),
  );

  console.log("\n[privilégios]");
  const anon = await connectAs("anon");
  const authenticated = await connectAs("authenticated");
  const serviceRole = await connectAs("service_role");

  for (const [role, client] of [
    ["anon", anon],
    ["authenticated", authenticated],
  ]) {
    const deniedRead = await attempt(client, "select * from public.rate_limit_buckets limit 1");
    check(
      `${role} não lê a tabela de contadores`,
      !deniedRead.ok && deniedRead.error.includes("permission denied"),
      deniedRead.ok ? "leitura permitida" : deniedRead.error,
    );

    const deniedWrite = await attempt(
      client,
      `insert into public.rate_limit_buckets (bucket, subject_hash, window_start, hits)
       values ('auth.login', $1, now(), 0)`,
      [await subjectHash("write-probe")],
    );
    check(
      `${role} não escreve na tabela de contadores`,
      !deniedWrite.ok && deniedWrite.error.includes("permission denied"),
      deniedWrite.ok ? "escrita permitida" : deniedWrite.error,
    );

    const deniedRpc = await attempt(
      client,
      "select * from public.consume_rate_limit('auth.login', $1, 5, 60)",
      [await subjectHash("rpc-probe")],
    );
    check(
      `${role} não executa consume_rate_limit`,
      !deniedRpc.ok && deniedRpc.error.includes("permission denied"),
      deniedRpc.ok ? "execução permitida" : deniedRpc.error,
    );
  }

  const serviceOk = await attempt(
    serviceRole,
    "select * from public.consume_rate_limit('auth.login', $1, 5, 60)",
    [await subjectHash("service-probe")],
  );
  check("service_role executa consume_rate_limit", serviceOk.ok, serviceOk.error ?? "");

  console.log("\n[limite por janela]");
  const subject = await subjectHash("limit");
  const results = [];
  for (let index = 0; index < 6; index += 1) {
    const outcome = await attempt(
      serviceRole,
      "select * from public.consume_rate_limit('auth.login', $1, 5, 60)",
      [subject],
    );
    if (!outcome.ok) {
      check("consume_rate_limit responde sempre", false, outcome.error);
      break;
    }
    results.push(outcome.rows[0]);
  }
  check(
    "as 5 primeiras tentativas são permitidas",
    results.slice(0, 5).every((row) => row.allowed === true),
    JSON.stringify(results),
  );
  check(
    "a 6ª tentativa é bloqueada",
    results[5]?.allowed === false,
    JSON.stringify(results[5]),
  );
  check(
    "remaining decresce até zero e não fica negativo",
    results.map((row) => row.remaining).join(",") === "4,3,2,1,0,0",
    results.map((row) => row.remaining).join(","),
  );
  check(
    "retry_after_seconds fica entre 1 e a janela",
    results.every((row) => row.retry_after_seconds >= 1 && row.retry_after_seconds <= 60),
    results.map((row) => row.retry_after_seconds).join(","),
  );

  const otherSubject = await attempt(
    serviceRole,
    "select * from public.consume_rate_limit('auth.login', $1, 5, 60)",
    [await subjectHash("other-subject")],
  );
  check(
    "sujeitos diferentes têm contadores independentes",
    otherSubject.ok && otherSubject.rows[0].allowed === true && otherSubject.rows[0].remaining === 4,
    JSON.stringify(otherSubject.rows?.[0] ?? otherSubject.error),
  );

  const otherBucket = await attempt(
    serviceRole,
    "select * from public.consume_rate_limit('booking.create', $1, 5, 60)",
    [subject],
  );
  check(
    "buckets diferentes têm contadores independentes",
    otherBucket.ok && otherBucket.rows[0].allowed === true,
    JSON.stringify(otherBucket.rows?.[0] ?? otherBucket.error),
  );

  console.log("\n[concorrência]");
  const concurrentSubject = await subjectHash("concurrency");
  const parallel = await Promise.all(
    Array.from({ length: 20 }, async () => {
      const client = await connectAs("service_role");
      return attempt(
        client,
        "select * from public.consume_rate_limit('auth.signup', $1, 5, 60)",
        [concurrentSubject],
      );
    }),
  );
  const allowedCount = parallel.filter((row) => row.ok && row.rows[0].allowed).length;
  check(
    "20 chamadas concorrentes com limite 5 permitem exatamente 5",
    parallel.every((row) => row.ok) && allowedCount === 5,
    `permitidas=${allowedCount}, erros=${parallel.filter((row) => !row.ok).length}`,
  );
  const storedHits = (
    await db.query(
      `select hits from public.rate_limit_buckets
        where bucket = 'auth.signup' and subject_hash = $1`,
      [concurrentSubject],
    )
  ).rows;
  check(
    "nenhum incremento é perdido (hits = 20)",
    storedHits.length === 1 && storedHits[0].hits === 20,
    JSON.stringify(storedHits),
  );

  console.log("\n[rotação de janela]");
  const rotatingSubject = await subjectHash("rotation");
  const firstWindow = [];
  for (let index = 0; index < 2; index += 1) {
    firstWindow.push(
      await attempt(
        serviceRole,
        "select * from public.consume_rate_limit('auth.recovery', $1, 2, 1)",
        [rotatingSubject],
      ),
    );
  }
  const exhausted = await attempt(
    serviceRole,
    "select * from public.consume_rate_limit('auth.recovery', $1, 2, 1)",
    [rotatingSubject],
  );
  check(
    "dentro da janela de 1s o limite de 2 é respeitado",
    firstWindow.every((row) => row.ok && row.rows[0].allowed) &&
      exhausted.ok &&
      exhausted.rows[0].allowed === false,
    JSON.stringify(exhausted.rows?.[0] ?? exhausted.error),
  );
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const nextWindow = await attempt(
    serviceRole,
    "select * from public.consume_rate_limit('auth.recovery', $1, 2, 1)",
    [rotatingSubject],
  );
  check(
    "após a janela o mesmo sujeito volta a ser permitido",
    nextWindow.ok && nextWindow.rows[0].allowed === true,
    JSON.stringify(nextWindow.rows?.[0] ?? nextWindow.error),
  );

  console.log("\n[validação de parâmetros]");
  const validHash = await subjectHash("param");
  await expectError(
    "bucket inválido é rejeitado",
    () =>
      serviceRole.query("select * from public.consume_rate_limit('Auth.Login', $1, 5, 60)", [
        validHash,
      ]),
    "invalid_rate_limit_bucket",
  );
  await expectError(
    "hash fora do formato é rejeitado",
    () => serviceRole.query("select * from public.consume_rate_limit('auth.login', 'not-a-hash', 5, 60)"),
    "invalid_rate_limit_subject",
  );
  await expectError(
    "limite zero é rejeitado",
    () =>
      serviceRole.query("select * from public.consume_rate_limit('auth.login', $1, 0, 60)", [
        validHash,
      ]),
    "invalid_rate_limit_limit",
  );
  await expectError(
    "janela acima de 24h é rejeitada",
    () =>
      serviceRole.query("select * from public.consume_rate_limit('auth.login', $1, 5, 86401)", [
        validHash,
      ]),
    "invalid_rate_limit_window",
  );

  console.log("\n[poda de janelas antigas]");
  await db.query(
    `insert into public.rate_limit_buckets (bucket, subject_hash, window_start, hits)
     values ('auth.login', $1, clock_timestamp() - interval '3 days', 9),
            ('auth.login', $2, clock_timestamp(), 1)`,
    [await subjectHash("old"), await subjectHash("fresh")],
  );
  const pruned = await attempt(
    serviceRole,
    "select public.prune_rate_limit_buckets(86400) as deleted",
  );
  check(
    "prune remove somente janelas fora da retenção",
    pruned.ok &&
      pruned.rows[0].deleted === 1 &&
      (
        await db.query(
          `select count(*)::int as total from public.rate_limit_buckets
            where window_start > clock_timestamp() - interval '1 day'`,
        )
      ).rows[0].total >= 1,
    JSON.stringify(pruned.rows?.[0] ?? pruned.error),
  );
  const secondPrune = await attempt(
    serviceRole,
    "select public.prune_rate_limit_buckets(86400) as deleted",
  );
  check(
    "prune é idempotente",
    secondPrune.ok && secondPrune.rows[0].deleted === 0,
    JSON.stringify(secondPrune.rows?.[0] ?? secondPrune.error),
  );
  await expectError(
    "retenção abaixo de 60s é rejeitada",
    () => serviceRole.query("select public.prune_rate_limit_buckets(30)"),
    "invalid_rate_limit_retention",
  );
  const anonPrune = await attempt(anon, "select public.prune_rate_limit_buckets(86400)");
  check(
    "anon não executa prune_rate_limit_buckets",
    !anonPrune.ok && anonPrune.error.includes("permission denied"),
    anonPrune.ok ? "execução permitida" : anonPrune.error,
  );

  console.log("\n[privacidade]");
  const stored = (
    await db.query(
      `select distinct subject_hash from public.rate_limit_buckets limit 5`,
    )
  ).rows;
  check(
    "somente hashes hex de 64 caracteres são persistidos",
    stored.every((row) => /^[0-9a-f]{64}$/.test(row.subject_hash)),
    JSON.stringify(stored),
  );
  check(
    "nenhum identificador em claro (e-mail/IP) é gravado",
    stored.every((row) => !/[@:.]/.test(row.subject_hash)),
  );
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
