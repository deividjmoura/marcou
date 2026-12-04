/**
 * Verificação de reconciliação de mídia (Issue #84).
 *
 * Garantia de consistência entre as referências de mídia no banco
 * (`services.image_path`, `providers.avatar_path`, `providers.cover_path`)
 * e os objetos do bucket `service-images`:
 *
 *   - referência quebrada: caminho referenciado no banco sem objeto no
 *     Storage (ex.: objeto apagado por fora do pipeline);
 *   - órfão: objeto no Storage sem referência no banco (ex.: falha de
 *     cleanup após substituição/remoção).
 *
 * A pipeline (src/server/media.ts) garante que falhas de cleanup nunca
 * produzam referência quebrada — a referência é atualizada/removida antes
 * da tentativa de apagar o objeto. Este harness exercita os fluxos no
 * PostgreSQL embutido (substituição com/sem cleanup, remoção, deleção por
 * fora do pipeline) e verifica que a reconciliação detecta os resíduos e
 * retorna ao estado consistente após a limpeza corretiva.
 *
 * A lógica de comparação canônica está em `src/server/media-reconciliation.ts`
 * (testada em unidade); aqui ela é aplicada sobre as listas vindas do SQL.
 * O harness emula somente `storage.buckets`, `storage.objects` e
 * `storage.foldername()` — não executa o Storage real de Supabase.
 *
 * Uso: node scripts/media-reconciliation-check.mjs
 */
import os from "node:os";
import path from "node:path";
import { readdir, readFile, rm } from "node:fs/promises";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { bootstrapStorageHarness } from "./storage-harness.mjs";

const { Client } = pg;
const PORT = 55481;
const PASSWORD = "marcou-media-recon";
const DATABASE = "marcou_media_reconciliation";
const MIGRATION_DIRECTORY = path.join(process.cwd(), "supabase", "migrations");

let passed = 0;
let failed = 0;

function check(name, condition, extra = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL ${name} ${extra}`);
  }
}

/**
 * Reconciliação sobre listas de referências e objetos (mesma semantica de
 * `reconcileMedia` em src/server/media-reconciliation.ts, testada em unidade).
 */
function reconcile(references, objectNames) {
  const refs = new Set(
    references.map((value) => value?.trim()).filter(Boolean),
  );
  const objects = new Set(
    objectNames.map((value) => value?.trim()).filter(Boolean),
  );
  const orphans = [...objects].filter((name) => !refs.has(name)).sort();
  const brokenReferences = [...refs]
    .filter((reference) => !objects.has(reference))
    .sort();
  return { orphans, brokenReferences, consistent: orphans.length === 0 && brokenReferences.length === 0 };
}

const databaseDir = path.join(os.tmpdir(), "marcou-media-recon-pg-data");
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

const admin = new Client({
  host: "127.0.0.1",
  port: PORT,
  user: "postgres",
  password: PASSWORD,
  database: "postgres",
});
await admin.connect();
await admin.query(`drop database if exists ${DATABASE}`);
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
  console.log(`aplicada: ${name}`);
}

// ---------------------------------------------------------------------------
// Fixtures: dois tenants, mídia dos três tipos (service/avatar/cover).
// ---------------------------------------------------------------------------
const providerA = "11111111-1111-4111-8111-111111111111";
const providerB = "22222222-2222-4222-8222-222222222222";
const serviceA1 = "33333333-3333-4333-8333-333333333333";
const ownerA = "aaaaaaaa-0000-4000-8000-00000000000a";
const ownerB = "aaaaaaaa-0000-4000-8000-00000000000b";

const avatarAPath = `providers/${providerA}/avatar/aaaa1111-1111-4111-8111-111111111111.png`;
const coverAPath = `providers/${providerA}/cover/bbbb2222-2222-4222-8222-222222222222.jpg`;
const serviceAImagePath = `providers/${providerA}/services/${serviceA1}/cccc3333-3333-4333-8333-333333333333.webp`;

await db.query(`
  insert into auth.users (id) values ($1), ($2)
`, [ownerA, ownerB]);
await db.query(`
  insert into public.providers (id, owner_id, slug, display_name)
  values ($1, $2, 'prestador-a', 'Prestador A'),
         ($3, $4, 'prestador-b', 'Prestador B')
`, [providerA, ownerA, providerB, ownerB]);
await db.query(`
  insert into public.services (id, provider_id, name, duration_minutes, price_cents)
  values ($1, $2, 'Serviço com imagem', 30, 5000),
         ('44444444-4444-4444-8444-444444444444', $3, 'Serviço legado sem imagem', 60, 8000)
`, [serviceA1, providerA, providerB]);
await db.query(`
  update public.providers
  set avatar_path = $1, cover_path = $2
  where id = $3
`, [avatarAPath, coverAPath, providerA]);
await db.query(`
  update public.services
  set image_path = $1
  where id = $2
`, [serviceAImagePath, serviceA1]);
await db.query(`
  insert into storage.objects (bucket_id, name, owner_id)
  values ('service-images', $1, $2), ('service-images', $3, $2), ('service-images', $4, $2)
`, [avatarAPath, ownerA, coverAPath, serviceAImagePath]);

// Variantes otimizadas (derivadas das referências acima): acompanhantes
// esperadas — a reconciliação não deve contá-las como órfãos.
await db.query(`
  insert into storage.objects (bucket_id, name, owner_id)
  values ('service-images', $1, $2), ('service-images', $3, $2), ('service-images', $4, $2)
`, [
  `providers/${providerA}/avatar/optimized/aaaa1111-1111-4111-8111-111111111111.png`,
  ownerA,
  `providers/${providerA}/cover/optimized/bbbb2222-2222-4222-8222-222222222222.jpg`,
  `providers/${providerA}/services/${serviceA1}/optimized/cccc3333-3333-4333-8333-333333333333.webp`,
]);

async function collectReferences() {
  const serviceRefs = await db.query(
    `select image_path as path from public.services where image_path is not null`,
  );
  const avatarRefs = await db.query(
    `select avatar_path as path from public.providers where avatar_path is not null`,
  );
  const coverRefs = await db.query(
    `select cover_path as path from public.providers where cover_path is not null`,
  );
  return [
    ...serviceRefs.rows.map((row) => row.path),
    ...avatarRefs.rows.map((row) => row.path),
    ...coverRefs.rows.map((row) => row.path),
  ];
}

async function collectObjectNames() {
  const references = await collectReferences();
  const refSet = new Set(references.map((value) => value?.trim()).filter(Boolean));
  const result = await db.query(
    `select name from storage.objects where bucket_id = 'service-images'`,
  );
  // Variantes otimizadas são derivadas deterministicamente das referências
  // (caminho `optimized/`): são acompanhantes esperadas, não são órfãos.
  return result.rows
    .map((row) => row.name)
    .filter((name) => {
      if (refSet.has(name)) return true;
      const marker = name.lastIndexOf("/optimized/");
      return marker === -1 || !refSet.has(name.replace("/optimized/", "/"));
    });
}

async function assertConsistent(label) {
  const report = reconcile(await collectReferences(), await collectObjectNames());
  check(
    label,
    report.consistent &&
      report.orphans.length === 0 &&
      report.brokenReferences.length === 0,
    JSON.stringify(report),
  );
}

// ---------------------------------------------------------------------------
// Verificações
// ---------------------------------------------------------------------------

// C0: a migration de requires_image está aplicada com default false (legado).
const requiresImageColumn = await db.query(
  `select column_name, column_default
     from information_schema.columns
    where table_name = 'services' and column_name = 'requires_image'`,
);
check(
  "coluna services.requires_image existe com default false (legado)",
  requiresImageColumn.rows.length === 1 &&
    requiresImageColumn.rows[0].column_default === "false",
  JSON.stringify(requiresImageColumn.rows),
);

// C1: estado base consistente (avatar + capa + imagem de serviço referenciados).
await assertConsistent("estado base: sem órfãos e sem referências quebradas");

// Variantes derivadas dos objetos fixturados (companheiros dos originais).
const serviceAImageVariantPath = `providers/${providerA}/services/${serviceA1}/optimized/cccc3333-3333-4333-8333-333333333333.webp`;
const avatarAImageVariantPath = `providers/${providerA}/avatar/optimized/aaaa1111-1111-4111-8111-111111111111.png`;

// C2: substituição com cleanup bem-sucedido mantém o estado consistente. O
// pipeline limpa o original anterior e a variante derivada juntos.
const replacedPath = `providers/${providerA}/services/${serviceA1}/dddd4444-4444-4444-8444-444444444444.png`;
await db.query(
  `insert into storage.objects (bucket_id, name, owner_id) values ('service-images', $1, $2)`,
  [replacedPath, ownerA],
);
await db.query(`update public.services set image_path = $1 where id = $2`, [
  replacedPath,
  serviceA1,
]);
await db.query(
  `delete from storage.objects
     where bucket_id = 'service-images' and name in ($1, $2)`,
  [serviceAImagePath, serviceAImageVariantPath],
);
await assertConsistent("substituição com cleanup: estado consistente");

// C3: falha de cleanup após substituição deixa os dois objetos anteriores
// (original + variante) como órfãos, detectados pela reconciliação; a limpeza
// corretiva restaura o estado consistente.
await db.query(
  `insert into storage.objects (bucket_id, name, owner_id) values ('service-images', $1, $2)`,
  [serviceAImagePath, ownerA],
);
await db.query(
  `insert into storage.objects (bucket_id, name, owner_id) values ('service-images', $1, $2)`,
  [serviceAImageVariantPath, ownerA],
);
{
  const report = reconcile(await collectReferences(), await collectObjectNames());
  check(
    "falha de cleanup: órfãos detectados sem referência quebrada",
    report.orphans.length === 2 &&
      report.orphans.includes(serviceAImagePath) &&
      report.orphans.includes(serviceAImageVariantPath) &&
      report.brokenReferences.length === 0,
    JSON.stringify(report),
  );
}
await db.query(
  `delete from storage.objects
     where bucket_id = 'service-images' and name in ($1, $2)`,
  [serviceAImagePath, serviceAImageVariantPath],
);
await assertConsistent("limpeza corretiva dos órfãos: estado consistente");

// C4: objeto apagado por fora do pipeline produz referência quebrada (e a
// variante derivada fica órfã), detectadas pela reconciliação; restaurar o
// original restaura a consistência.
await db.query(`delete from storage.objects where bucket_id = 'service-images' and name = $1`, [
  avatarAPath,
]);
{
  const report = reconcile(await collectReferences(), await collectObjectNames());
  check(
    "deletação por fora do pipeline: referência quebrada detectada",
    report.brokenReferences.length === 1 &&
      report.brokenReferences[0] === avatarAPath &&
      // A variante derivada permanece como acompanhante da referência (que é
      // quebrada); o cleanup do pipeline remove original + variante juntos.
      report.orphans.length === 0,
    JSON.stringify(report),
  );
}
await db.query(
  `insert into storage.objects (bucket_id, name, owner_id) values ('service-images', $1, $2)`,
  [avatarAPath, ownerA],
);
await assertConsistent("restauração do objeto: referência quebrada resolvida");

// C5: remoção normal (referência + objeto) mantém o estado consistente.
await db.query(`update public.services set image_path = null where id = $1`, [
  serviceA1,
]);
await db.query(`delete from storage.objects where bucket_id = 'service-images' and name = $1`, [
  replacedPath,
]);
await assertConsistent("remoção normal: estado consistente");

// C6: o check de formato do banco rejeita image_path malformado.
let malformedRejected = false;
try {
  await db.query(
    `insert into public.services (provider_id, name, duration_minutes, price_cents, image_path)
     values ($1, 'Serviço com caminho ruim', 30, 1000, 'https://exemplo.com/imagem.png')`,
    [providerB],
  );
} catch (error) {
  malformedRejected = String(error?.message ?? error).includes(
    "services_image_path_format",
  );
}
check("check de formato rejeita image_path que não segue o contrato de caminho", malformedRejected);

// C7: a reconciliação é scoped ao bucket service-images — objetos de outro
// bucket não são contabilizados como órfãos.
await db.query(
  `insert into storage.buckets (id, name, public) values ('social-media', 'social-media', false)
   on conflict (id) do update set name = excluded.name`,
);
await db.query(
  `insert into storage.objects (bucket_id, name, owner_id)
   values ('social-media', 'posts/outro-tenant/xxx.png', $1)`,
  [ownerB],
);
await assertConsistent("objetos de outro bucket não são órfãos da reconciliação");

// C8: referências nulas não são contabilizadas (legado sem imagem).
const nullRefs = await db.query(
  `select count(*) as total from public.services where image_path is null`,
);
check(
  "serviços legados sem imagem não geram referência quebrada",
  Number(nullRefs.rows[0].total) >= 1,
  JSON.stringify(nullRefs.rows),
);

// C9: a gramática estendida aceita o segmento optimized/ nas constraints de
// formato (caminho de variante como referência é válido).
const variantServicePath = `providers/${providerA}/services/${serviceA1}/optimized/dddd4444-4444-4444-8444-444444444444.png`;
const variantServiceInsert = await db.query(
  `insert into public.services (provider_id, name, duration_minutes, price_cents, image_path)
   values ($1, 'Serviço com variante', 30, 1000, $2) returning id`,
  [providerA, variantServicePath],
);
check(
  "check de formato aceita caminho com segmento optimized/",
  variantServiceInsert.rows.length === 1,
  JSON.stringify(variantServiceInsert.rows),
);

// C10: a política de Storage relaxada aceita objeto de variante pelo dono e
// rejeita a mesma variante de outro tenant (ownership mantido na gramática).
const variantObjectPath = `providers/${providerA}/services/${serviceA1}/optimized/eeee5555-5555-4555-8555-555555555555.png`;
async function tryInsertAs(uid) {
  const client = new Client({
    host: "127.0.0.1",
    port: PORT,
    database: DATABASE,
    user: "authenticated",
    password: PASSWORD,
  });
  await client.connect();
  await client.query("select set_config('request.jwt.claim.sub', $1, false)", [uid]);
  try {
    await client.query(
      `insert into storage.objects (bucket_id, name) values ('service-images', $1)`,
      [variantObjectPath],
    );
    return true;
  } catch {
    return false;
  } finally {
    await client.query(
      `delete from storage.objects where bucket_id = 'service-images' and name = $1`,
      [variantObjectPath],
    );
    await client.end();
  }
}
check(
  "política de Storage aceita variante otimizada do dono",
  await tryInsertAs(ownerA),
);
check(
  "política de Storage rejeita variante otimizada de outro tenant",
  !(await tryInsertAs(ownerB)),
);

await db.end();
await admin.end();
await postgres.stop();

console.log(`\nresultado: ${passed} verificações ok, ${failed} falhas`);
process.exit(failed === 0 ? 0 : 1);
