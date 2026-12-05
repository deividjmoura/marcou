/** Posts media: real PostgreSQL negative tenant/grant, lease, post creation and GC race tests. No remote database. */
import os from "node:os";
import path from "node:path";
import { readdir, readFile, rm } from "node:fs/promises";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { bootstrapStorageHarness } from "./storage-harness.mjs";

const { Client } = pg;
const PORT = 55453;
const PASSWORD = "marcou-post-media-test";
const DATABASE = "marcou_post_media";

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

async function expectError(name, operation, messagePart) {
  try {
    await operation();
    check(name, false, "(não lançou erro)");
  } catch (error) {
    const text = String(error?.message ?? error);
    check(
      name,
      text.includes(messagePart),
      `esperava "${messagePart}", obteve "${text}"`,
    );
  }
}

const databaseDir = path.join(os.tmpdir(), "marcou-post-media-pg-data");
const postgres = new EmbeddedPostgres({
  databaseDir,
  user: "postgres",
  password: PASSWORD,
  port: PORT,
  persistent: false,
  autoRehydrateSymlinks: true,
});

let admin;
let db;
const roleClients = [];

try {
  await rm(databaseDir, { recursive: true, force: true });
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
    grant usage on schema auth to anon, authenticated, service_role;
    alter role service_role bypassrls;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  `);
  await bootstrapStorageHarness(db);

  const migrationDirectory = path.join(process.cwd(), "supabase", "migrations");
  const migrationNames = (await readdir(migrationDirectory))
    .filter((name) => name.endsWith(".sql"))
    .sort();

  for (const name of migrationNames) {
    const sql = await readFile(path.join(migrationDirectory, name), "utf8");
    await db.query(sql);
    console.log(`aplicada: supabase/migrations/${name}`);
  }

  const uid = () => crypto.randomUUID();
  const ownerA = uid(),
    ownerB = uid(),
    providerA = uid(),
    providerB = uid(),
    postA = uid(),
    postB = uid();
  const avatarA = `providers/${providerA}/avatar/${uid()}.webp`;
  await db.query("insert into auth.users(id) values ($1),($2)", [ownerA, ownerB]);
  await db.query(
    `insert into public.profiles(id,display_name) values ($1,'Media A'),($2,'Media B')`,
    [ownerA, ownerB],
  );
  await db.query(
    `insert into public.providers(id,owner_id,slug,display_name,is_published,avatar_path)
     values ($1,$2,'media-a','Media A',true,$5),($3,$4,'media-b','Media B',true,null)`,
    [providerA, ownerA, providerB, ownerB, avatarA],
  );
  const svcA = (
    await db.query(
      `insert into public.services(provider_id,name,duration_minutes,price_cents,is_active)
       values ($1,'Corte de teste',45,9500,true) returning id`,
      [providerA],
    )
  ).rows[0].id;
  await db.query(
    `insert into public.social_posts(id,provider_id,kind,caption)
     values ($1,$2,'result','Resultado do trabalho finalizado'),($3,$4,'result','Resultado do trabalho finalizado')`,
    [postA, providerA, postB, providerB],
  );

  const asRole = async (role, actor) => {
    const client = new Client({
      host: "127.0.0.1",
      port: PORT,
      user: role,
      password: PASSWORD,
      database: DATABASE,
    });
    await client.connect();
    roleClients.push(client);
    if (actor)
      await client.query(`select set_config('request.jwt.claim.sub',$1,false)`, [actor]);
    return client;
  };
  const a = await asRole("authenticated", ownerA),
    b = await asRole("authenticated", ownerB);
  const anon = await asRole("anon"),
    service = await asRole("service_role");

  for (const actor of [a, b, anon]) {
    await expectError(
      "client cannot reserve even with a forged actor",
      () => actor.query("select public.reserve_social_media($1,$2,1)", [ownerA, postA]),
      "permission denied",
    );
    await expectError(
      "client cannot attach arbitrary metadata",
      () => actor.query(`select public.attach_social_media($1,$2,'[]')`, [ownerA, postA]),
      "permission denied",
    );
    await expectError(
      "client cannot run GC",
      () => actor.query("select public.claim_social_media_orphans(100)"),
      "permission denied",
    );
    await expectError(
      "client cannot resolve private paths",
      () => actor.query("select public.resolve_social_post_media($1,0)", [postA]),
      "permission denied",
    );
    await expectError(
      "client cannot clear another tenant media",
      () => actor.query("select public.clear_social_media($1,$2)", [ownerA, postA]),
      "permission denied",
    );
    await expectError(
      "client cannot inspect internal ledger",
      () => actor.query("select * from public.social_media_objects"),
      "permission denied",
    );
    await expectError(
      "client cannot spoof a verified reference",
      () =>
        actor.query(
          `insert into public.social_post_media(post_id,position,storage_path,role,aspect,alt_text)
           values($1,0,'forged-path','single','square','Imagem falsificada')`,
          [postA],
        ),
      "permission denied",
    );
    await expectError(
      "client cannot update inspected reference",
      () =>
        actor.query(
          `update public.social_post_media set storage_path='forged-path' where post_id=$1`,
          [postA],
        ),
      "permission denied",
    );
    await expectError(
      "client cannot delete inspected reference directly",
      () => actor.query(`delete from public.social_post_media where post_id=$1`, [postA]),
      "permission denied",
    );
  }

  // ALTO-04 + #206: criação real de post de serviço, rascunho com mídia e projeção completa
  const createdServicePost = (
    await a.query(
      `select public.create_social_post('service','Divulgação completa do corte assinatura',$1,null,null) as out`,
      [svcA],
    )
  ).rows[0].out;
  check(
    "create_social_post('service') publica imediatamente com serviço vinculado",
    createdServicePost?.status === "published" && Boolean(createdServicePost?.id),
    JSON.stringify(createdServicePost),
  );

  const feedProjection = (
    await anon.query(`select public.get_public_social_feed(null,null,10) as out`)
  ).rows[0].out;
  const projectedSvcItem = feedProjection.items.find(
    (item) => item.id === createdServicePost.id,
  );
  check(
    "ALTO-04: feed público projeta kind=service, serviceId, servicePriceCents e authorAvatarPath",
    projectedSvcItem?.kind === "service" &&
      projectedSvcItem?.serviceId === svcA &&
      projectedSvcItem?.servicePriceCents === 9500 &&
      projectedSvcItem?.authorAvatarPath === avatarA,
    JSON.stringify(projectedSvcItem),
  );

  const createdMediaDraft = (
    await a.query(
      `select public.create_social_post('product','Apresentando nosso óleo finalizador autoral',null,null,'Óleo Botânico') as out`,
    )
  ).rows[0].out;
  check(
    "create_social_post('product') cria rascunho aguardando mídia inspecionada",
    createdMediaDraft?.status === "draft",
  );
  await expectError(
    "set_social_post_status bloqueia publicar tipo com mídia sem objeto attached",
    () =>
      a.query(`select public.set_social_post_status($1,'published')`, [createdMediaDraft.id]),
    "exige imagem inspecionada",
  );

  await expectError(
    "server RPC rechecks cross-tenant ownership",
    () => service.query("select public.reserve_social_media($1,$2,1)", [ownerA, postB]),
    "media_forbidden",
  );
  await expectError(
    "server clear rechecks cross-tenant ownership",
    () => service.query("select public.clear_social_media($1,$2)", [ownerA, postB]),
    "media_forbidden",
  );
  for (const count of [0, 5, null]) {
    await expectError(
      "invalid quantity rejected",
      () => service.query("select public.reserve_social_media($1,$2,$3)", [ownerA, postA, count]),
      "media_count",
    );
  }
  const reserve = async (post = postA, count = 1) =>
    (await service.query("select public.reserve_social_media($1,$2,$3) as paths", [ownerA, post, count]))
      .rows[0].paths;
  const paths = await reserve(postA, 2);
  check(
    "paths generated as UUIDs by server",
    paths.every((p) => p.startsWith(`providers/${providerA}/posts/${postA}/`) && p.endsWith(".webp")),
  );
  const media = (storagePath) => ({
    path: storagePath,
    width: 800,
    height: 600,
    aspect: "landscape",
    alt: "Resultado completo do trabalho",
  });
  const attach = async (items, post = postA, actor = ownerA) =>
    service.query("select public.attach_social_media($1,$2,$3) as old", [
      actor,
      post,
      JSON.stringify(items),
    ]);
  await expectError(
    "cannot attach foreign draft via server",
    () => attach([media(paths[0])], postB),
    "media_forbidden",
  );
  await expectError(
    "cannot attach fabricated path without lease",
    () => attach([media(`providers/${providerA}/posts/${postA}/${uid()}.webp`)]),
    "media_lease_invalid",
  );
  await expectError("parallel reservation quota is bounded", () => reserve(postA, 3), "media_busy");
  await attach(paths.map(media));
  check(
    "owner sees exactly two verified references",
    (await a.query("select * from public.social_post_media where post_id=$1", [postA])).rowCount === 2,
  );
  check(
    "tenant B cannot read A media",
    (await b.query("select * from public.social_post_media where post_id=$1", [postA])).rowCount === 0,
  );
  await expectError(
    "lease cannot be reused to overwrite data",
    () => attach([media(paths[0])]),
    "media_lease_invalid",
  );
  check(
    "draft is never resolved publicly",
    (await service.query("select public.resolve_social_post_media($1,0) as path", [postA])).rows[0]
      .path === null,
  );

  // Publicar pelo titular agora funciona porque há mídia attached no ledger!
  const publishedViaRpc = (
    await a.query(`select public.set_social_post_status($1,'published') as out`, [postA])
  ).rows[0].out;
  check(
    "set_social_post_status publica rascunho de mídia após inspeção/attach",
    publishedViaRpc?.status === "published",
  );
  check(
    "published inspected media resolves",
    (await service.query("select public.resolve_social_post_media($1,0) as path", [postA])).rows[0]
      .path === paths[0],
  );
  await db.query("update public.providers set is_published=false where id=$1", [providerA]);
  check(
    "hidden provider is not resolved",
    (await service.query("select public.resolve_social_post_media($1,0) as path", [postA])).rows[0]
      .path === null,
  );
  await db.query("update public.providers set is_published=true where id=$1", [providerA]);
  await expectError("published post does not accept uploads", () => reserve(), "media_forbidden");
  await db.query("update public.social_posts set status='draft' where id=$1", [postA]);

  const object = async (bucket, storagePath, age = "48 hours") =>
    db.query(
      `insert into storage.objects(bucket_id,name,created_at) values($1,$2,now()-$3::interval)`,
      [bucket, storagePath, age],
    );
  for (const storagePath of paths) await object("service-images", storagePath);
  const orphan = `providers/${providerA}/posts/${postA}/${uid()}.webp`;
  const young = `providers/${providerA}/posts/${postA}/${uid()}.webp`;
  const serviceImage = `providers/${providerA}/services/${uid()}/${uid()}.webp`;
  const avatar = `providers/${providerA}/avatar/${uid()}.webp`;
  const legacy = `social/${providerA}/${postA}/${uid()}.png`;
  await object("service-images", orphan);
  await object("service-images", young, "1 hour");
  await object("service-images", serviceImage);
  await object("service-images", avatar);
  await object("social-media", legacy);
  const activeLease = (await reserve())[0];
  await object("service-images", activeLease);
  const gc = async () =>
    (await service.query("select * from public.claim_social_media_orphans(100)")).rows;
  const claimed = await gc();
  check(
    "GC claims only old unreferenced post objects",
    claimed.length === 2 &&
      claimed.some((c) => c.storage_path === orphan) &&
      claimed.some((c) => c.storage_path === legacy),
  );
  check(
    "GC keeps referenced, young, in-flight, service and avatar objects",
    !claimed.some((c) => [...paths, young, activeLease, serviceImage, avatar].includes(c.storage_path)),
  );
  check("failed physical deletions can be retried", (await gc()).length === 2);
  await expectError(
    "claimed object cannot be resurrected even by stale worker",
    () =>
      db.query(
        `insert into public.social_post_media(post_id,position,storage_path,aspect,alt_text)
         values($1,2,$2,'square','Tentativa de reviver objeto')`,
        [postA, orphan],
      ),
    "media_deleting",
  );
  await db.query(
    "update public.social_media_objects set created_at=now()-interval '25 hours' where storage_path=$1",
    [activeLease],
  );
  check("abandoned uploads become collectible", (await gc()).some((c) => c.storage_path === activeLease));
  await expectError(
    "expired lease cannot finalize after GC",
    () => attach([media(activeLease)]),
    "media_lease_invalid",
  );

  const race = `providers/${providerA}/posts/${postA}/${uid()}.webp`;
  await object("service-images", race);
  await db.query("begin");
  await db.query("select pg_advisory_xact_lock(hashtextextended($1,84))", [race]);
  await db.query(
    `insert into public.social_post_media(post_id,position,storage_path,aspect,alt_text)
     values($1,2,$2,'square','Objeto vinculado durante reconciliação')`,
    [postA, race],
  );
  const servicePid = (await service.query("select pg_backend_pid() as id")).rows[0].id;
  const concurrent = gc();
  let blocked = false;
  for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
    blocked = (await db.query("select cardinality(pg_blocking_pids($1)) > 0 as blocked", [servicePid]))
      .rows[0].blocked;
  }
  check("race test actually observes GC waiting on attachment fence", blocked);
  await db.query("commit");
  check("GC rechecks references after concurrent attachment", !(await concurrent).some((c) => c.storage_path === race));

  for (const [bucket, storagePath] of [
    ["service-images", orphan],
    ["social-media", legacy],
  ]) {
    await expectError(
      "direct browser Storage upload bypass is denied",
      () =>
        a.query("insert into storage.objects(bucket_id,name) values($1,$2)", [
          bucket,
          storagePath.replace(/\/[0-9a-f-]{36}\.(png|webp)$/, `/${uid()}.webp`),
        ]),
      "row-level security",
    );
  }
  await db.query("update public.social_media_objects set created_at=now()-interval '25 hours' where state='attached'");
  await service.query("select public.clear_social_media($1,$2)", [ownerA, postA]);
  check(
    "remove clears refs before physical deletion",
    (await a.query("select * from public.social_post_media where post_id=$1", [postA])).rowCount === 0,
  );
  check("removed old objects become orphans", (await gc()).some((c) => paths.includes(c.storage_path)));
  const unsafe = (
    await db.query(
      `select proname from pg_proc where pronamespace='public'::regnamespace and prosecdef
         and proname in ('reserve_social_media','attach_social_media','clear_social_media','claim_social_media_orphans','resolve_social_post_media','fence_social_media_deletion')
         and not ('search_path=pg_catalog, public'=any(proconfig))`,
    )
  ).rows;
  check("all new definers pin search_path", unsafe.length === 0);
  console.log(`\nresultado post-media: ${passed} passaram, ${failed} falharam`);
} catch (error) {
  failed++;
  console.error("FAIL post-media harness:", error);
} finally {
  await Promise.allSettled(roleClients.map((client) => client.end()));
  if (db) await db.end().catch(() => undefined);
  if (admin) await admin.end().catch(() => undefined);
  await postgres.stop().catch(() => undefined);
}
process.exitCode = failed === 0 ? 0 : 1;
