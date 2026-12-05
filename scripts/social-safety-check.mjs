/**
 * Integração PostgreSQL dos controles de segurança social (Issue #103).
 *
 * Aplica todas as migrations em ordem em cluster efêmero e valida o
 * comportamento real de social_blocks, social_mutes e social_reports:
 * idempotência de block/mute/report, enforcement simétrico do bloqueio em
 * `social_follow_allowed` e no feed com espectador, anon sem efeito,
 * privacidade do bloqueado e do denunciante (RLS + ausência de RPC), fila de
 * moderação exclusiva de service_role e limites de descrição.
 *
 * Complementa (não substitui): privileges-check (matriz de grants),
 * rls-isolation-check (allowlists de EXECUTE/leituras públicas) e os harnesses
 * social-foundation/social-engagement (fundação e engajamento).
 *
 * Uso: node scripts/social-safety-check.mjs
 */
import os from "node:os";
import path from "node:path";
import { readdir, readFile, rm } from "node:fs/promises";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { bootstrapStorageHarness } from "./storage-harness.mjs";

const { Client } = pg;
const PORT = 55455;
const PASSWORD = "marcou-safety-test";
const DATABASE = "marcou_safety";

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

const databaseDir = path.join(os.tmpdir(), "marcou-safety-pg-data");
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

  console.log("\n[catálogo]");
  const safetyTables = ["social_blocks", "social_mutes", "social_reports"];
  for (const table of safetyTables) {
    const rls = (await db.query(
      `select c.relrowsecurity as rls from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = $1`,
      [table],
    )).rows[0]?.rls;
    check(`public.${table} existe com RLS ativo`, rls === true);
  }

  const anonPolicies = (await db.query(
    `select tablename from pg_policies
      where schemaname = 'public'
        and tablename in ('social_blocks','social_mutes','social_reports')
        and (array['public','anon'] <@ roles::text[])`,
  )).rows;
  check("nenhuma política de segurança concede leitura/escrita a anon", anonPolicies.length === 0);

  const reportsWritePolicies = (await db.query(
    `select count(*)::int as n from pg_policies
      where schemaname = 'public' and tablename = 'social_reports'
        and cmd in ('UPDATE','DELETE')`,
  )).rows[0].n;
  check("denúncia não tem UPDATE/DELETE do autor (retenção)", reportsWritePolicies === 0);

  // ------------------------------------------------------------------ massa
  const uuid = () => crypto.randomUUID();
  const ownerA = uuid();
  const ownerB = uuid();
  const user1 = uuid();
  const user2 = uuid();
  await db.query(`insert into auth.users (id) values ($1), ($2), ($3), ($4)`, [
    ownerA,
    ownerB,
    user1,
    user2,
  ]);
  await db.query(
    `insert into public.profiles (id, display_name, phone)
     values
       ($1, 'Prestador A', '47911112222'),
       ($2, 'Prestador B', '47922223333'),
       ($3, 'Cliente Um', '47933334444'),
       ($4, 'Cliente Dois', '47944445555')`,
    [ownerA, ownerB, user1, user2],
  );

  const providerA = (
    await db.query(
      `insert into public.providers (owner_id, slug, display_name, timezone, is_published)
       values ($1, 'safety-a', 'Safety A', 'America/Sao_Paulo', true) returning id`,
      [ownerA],
    )
  ).rows[0].id;
  const providerB = (
    await db.query(
      `insert into public.providers (owner_id, slug, display_name, timezone, is_published)
       values ($1, 'safety-b', 'Safety B', 'America/Sao_Paulo', true) returning id`,
      [ownerB],
    )
  ).rows[0].id;

  const postA = (
    await db.query(
      `insert into public.social_posts (provider_id, kind, caption, status, published_at)
       values ($1, 'result', 'Resultado de instalação concluída com acabamento alinhado', 'published', now())
       returning id`,
      [providerA],
    )
  ).rows[0].id;
  const postB = (
    await db.query(
      `insert into public.social_posts (provider_id, kind, caption, status, published_at)
       values ($1, 'tip', 'Dica de manutenção preventiva para durar mais tempo', 'published', now())
       returning id`,
      [providerB],
    )
  ).rows[0].id;

  const commentB = (
    await db.query(
      `insert into public.social_comments (post_id, user_id, body)
       values ($1, $2, 'Comentário que será alvo de denúncia na validação') returning id`,
      [postA, user2],
    )
  ).rows[0].id;

  async function asRole(role, userId) {
    const client = new Client({
      host: "127.0.0.1",
      port: PORT,
      database: DATABASE,
      user: role,
      password: PASSWORD,
    });
    await client.connect();
    if (userId) {
      await client.query(
        `select set_config('request.jwt.claim.sub', $1, false)`,
        [userId],
      );
    }
    roleClients.push(client);
    return client;
  }

  const user1Client = await asRole("authenticated", user1);
  const user2Client = await asRole("authenticated", user2);
  const ownerAClient = await asRole("authenticated", ownerA);
  const ownerBClient = await asRole("authenticated", ownerB);
  const anonClient = await asRole("anon");
  const serviceClient = await asRole("service_role");

  const rpc = (client, name, args) =>
    client.query(
      `select public.${name}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as out`,
      args,
    );
  const single = (result) => result.rows[0]?.out;

  console.log("\n[bloqueio: idempotência e guardas]");
  const block1 = single(await rpc(user1Client, "toggle_social_block", [ownerB]));
  check("bloquear ativa estado", block1?.blocked === true);
  const block2 = single(await rpc(user1Client, "toggle_social_block", [ownerB]));
  check("bloquear de novo desfaz (toggle idempotente)", block2?.blocked === false);
  const block3 = single(await rpc(user1Client, "toggle_social_block", [ownerB]));
  check("terceira chamada reativa sem duplicar", block3?.blocked === true);
  const blockRows = (await db.query(
    `select count(*)::int as n from public.social_blocks`,
  )).rows[0].n;
  check("exatamente um registro de bloqueio", blockRows === 1);

  await expectError(
    "auto-bloqueio é negado",
    () => rpc(user1Client, "toggle_social_block", [user1]),
    "não é possível bloquear a própria conta",
  );
  await expectError(
    "conta inexistente é negada",
    () => rpc(user1Client, "toggle_social_block", [uuid()]),
    "conta não encontrada",
  );
  await expectError(
    "anon não executa toggle_social_block",
    () => anonClient.query(`select public.toggle_social_block($1)`, [ownerA]),
    "permission denied for function",
  );

  console.log("\n[enforcement do bloqueio no follow — par autor↔autor]");
  // Estabelece follows bilaterais ANTES do bloqueio para provar remoção imediata.
  await rpc(user1Client, "toggle_social_block", [ownerB]); // desliga o do teste de guardas
  const preFollowAB = single(await rpc(ownerAClient, "toggle_social_follow", [providerB]));
  const preFollowBA = single(await rpc(ownerBClient, "toggle_social_follow", [providerA]));
  check("follows bilaterais ativos antes do bloqueio", preFollowAB?.following === true && preFollowBA?.following === true);

  const enforcementBlock = single(await rpc(ownerBClient, "toggle_social_block", [ownerA]));
  check("bloqueio de enforcement ativo (ownerB bloqueia ownerA)", enforcementBlock?.blocked === true);

  const bilateralFollowsRemaining = (await db.query(
    `select count(*)::int as n from public.social_follows
      where (follower_id = $1 and provider_id = $2)
         or (follower_id = $3 and provider_id = $4)`,
    [ownerA, providerB, ownerB, providerA],
  )).rows[0].n;
  check("bloquear desfaz follows existentes nas duas direções", bilateralFollowsRemaining === 0);

  const allowedAfterBlock = single(
    await ownerBClient.query(`select public.social_follow_allowed($1, $2) as out`, [ownerB, providerA]),
  );
  check("follow de quem bloqueou fica negado", allowedAfterBlock === false);
  const allowedReverse = single(
    await ownerBClient.query(`select public.social_follow_allowed($1, $2) as out`, [ownerA, providerB]),
  );
  check("bloqueio é simétrico: bloqueado também não segue", allowedReverse === false);
  await expectError(
    "toggle_social_follow rejeita par bloqueado",
    () => rpc(ownerAClient, "toggle_social_follow", [providerB]),
    "não disponível",
  );
  await expectError(
    "INSERT direto em social_follows é negado por RLS RESTRICTIVE quando bloqueado",
    () => ownerAClient.query(
      `insert into public.social_follows (follower_id, provider_id) values ($1, $2)`,
      [ownerA, providerB],
    ),
    "row-level security",
  );

  // Engajamento sobre posts (curtir, salvar, comentar, ler comentários) e listas
  // também devem ser negados entre contas bloqueadas nas duas direções.
  await expectError(
    "toggle_social_reaction rejeita par bloqueado",
    () => rpc(ownerAClient, "toggle_social_reaction", [postB, "like"]),
    "não disponível",
  );
  await expectError(
    "toggle_social_save rejeita par bloqueado",
    () => rpc(ownerAClient, "toggle_social_save", [postB]),
    "não disponível",
  );
  await expectError(
    "add_social_comment rejeita par bloqueado",
    () => rpc(ownerAClient, "add_social_comment", [postB, "Comentário bloqueado"]),
    "não disponível",
  );
  await expectError(
    "INSERT direto em social_reactions é negado por RLS RESTRICTIVE quando bloqueado",
    () => ownerAClient.query(
      `insert into public.social_reactions (post_id, user_id, kind) values ($1, $2, 'like')`,
      [postB, ownerA],
    ),
    "row-level security",
  );
  const blockedCommentsView = single(
    await rpc(ownerAClient, "get_public_social_comments", [postB]),
  );
  check(
    "get_public_social_comments retorna página vazia quando bloqueado pelo autor do post",
    Array.isArray(blockedCommentsView?.items) && blockedCommentsView.items.length === 0,
  );
  const blockedFollowersView = single(
    await rpc(ownerAClient, "get_public_provider_followers", [providerB]),
  );
  check(
    "get_public_provider_followers retorna página vazia para par bloqueado",
    blockedFollowersView?.followerCount === 0 && blockedFollowersView?.items?.length === 0,
  );
  const blockedFollowState = single(
    await rpc(ownerAClient, "get_social_follow_state", [providerB]),
  );
  check(
    "get_social_follow_state oculta contagem e estado para par bloqueado",
    blockedFollowState?.following === false && blockedFollowState?.followerCount === 0,
  );

  console.log("\n[feed com espectador: bloqueio e mute]");
  const anonFeed = single(await rpc(anonClient, "get_public_social_feed", []));
  check("anon continua vendo tudo (contrato da #90 preservado)", anonFeed?.items?.length === 2);
  const blockerFeed = single(
    await rpc(ownerBClient, "get_public_social_feed", []),
  );
  check(
    "quem bloqueou não vê o bloqueado no feed",
    blockerFeed?.items?.length === 1 && blockerFeed.items[0]?.authorSlug === "safety-b",
    `recebeu ${JSON.stringify(blockerFeed?.items?.map((i) => i.authorSlug))}`,
  );
  const blockedTargetFeed = single(
    await rpc(ownerAClient, "get_public_social_feed", []),
  );
  check(
    "bloqueado também não vê quem o bloqueou (simétrico)",
    blockedTargetFeed?.items?.length === 1 && blockedTargetFeed.items[0]?.authorSlug === "safety-a",
    `recebeu ${JSON.stringify(blockedTargetFeed?.items?.map((i) => i.authorSlug))}`,
  );
  const unblock = single(await rpc(ownerBClient, "toggle_social_block", [ownerA]));
  check("desbloquear restaura feed", unblock?.blocked === false);
  const allowedAfterUnblock = single(
    await ownerBClient.query(`select public.social_follow_allowed($1, $2) as out`, [ownerA, providerB]),
  );
  check("follow volta a ser permitido sem bloqueio", allowedAfterUnblock === true);
  const restoredFeed = single(
    await rpc(ownerAClient, "get_public_social_feed", []),
  );
  check("feed volta ao completo para o par desbloqueado", restoredFeed?.items?.length === 2);

  console.log("\n[feed com espectador: mute]");
  const noBlockFeed = single(
    await rpc(user1Client, "get_public_social_feed", []),
  );
  check("espectador sem bloqueio vê tudo", noBlockFeed?.items?.length === 2);

  const muteOn = single(await rpc(user1Client, "set_social_mute", [ownerA, true]));
  check("mute ativa estado", muteOn?.muted === true);
  const muteAgain = single(await rpc(user1Client, "set_social_mute", [ownerA, true]));
  check("mute repetido é idempotente", muteAgain?.muted === true);
  await expectError(
    "auto-mute é negado",
    () => rpc(user1Client, "set_social_mute", [user1, true]),
    "não é possível silenciar a própria conta",
  );
  // Mute é assimétrico e silencioso: só o feed do muter muda.
  const mutedFeed = single(await rpc(user1Client, "get_public_social_feed", []));
  check(
    "feed do muter deixa de mostrar o mutado",
    mutedFeed?.items?.length === 1 && mutedFeed.items[0]?.authorSlug === "safety-b",
    `recebeu ${JSON.stringify(mutedFeed?.items?.map((i) => i.authorSlug))}`,
  );
  const mutedOthersFeed = single(
    await rpc(user2Client, "get_public_social_feed", []),
  );
  check("outro espectador não afetado pelo mute alheio", mutedOthersFeed?.items?.length === 2);
  const muteOff = single(await rpc(user1Client, "set_social_mute", [ownerA, false]));
  check("mute explícito desliga", muteOff?.muted === false);
  const afterMuteOffFeed = single(await rpc(user1Client, "get_public_social_feed", []));
  check("sem mute, feed do espectador volta ao completo", afterMuteOffFeed?.items?.length === 2);
  const muteRows = (await db.query(
    `select count(*)::int as n from public.social_mutes`,
  )).rows[0].n;
  check("nenhum resíduo de mute", muteRows === 0);

  console.log("\n[denúncia: idempotência, referência e privacidade]");
  const report1 = single(await rpc(user1Client, "create_social_report", ["post", postB, "spam", "Mesma mensagem repetida em vários posts"]));
  check("denúncia abre com status open", report1?.status === "open");
  const report2 = single(await rpc(user1Client, "create_social_report", ["post", postB, "harassment", null]));
  check("denúncia aberta duplicada devolve a mesma", report2?.reportId === report1?.reportId);
  const openRows = (await db.query(
    `select count(*)::int as n from public.social_reports where target_id = $1`, [postB],
  )).rows[0].n;
  check("não há segunda linha aberta para o mesmo par", openRows === 1);

  const report3 = single(await rpc(user2Client, "create_social_report", ["post", postB, "spam", null]));
  check("outro denunciante cria caso próprio", report3?.reportId !== report1?.reportId);

  await expectError(
    "motivo fora do catálogo é negado",
    () => rpc(user1Client, "create_social_report", ["post", postB, "odio", null]),
    "motivo não suportado",
  );
  await expectError(
    "tipo de alvo fora do catálogo é negado",
    () => rpc(user1Client, "create_social_report", ["perfil", postB, "spam", null]),
    "tipo de alvo não suportado",
  );
  await expectError(
    "alvo inexistente é negado",
    () => rpc(user1Client, "create_social_report", ["post", uuid(), "spam", null]),
    "alvo não encontrado",
  );
  await expectError(
    "review ainda não é alvo disponível (#102)",
    () => rpc(user1Client, "create_social_report", ["review", uuid(), "spam", null]),
    "alvo indisponível",
  );
  await expectError(
    "message ainda não é alvo disponível (#100)",
    () => rpc(user1Client, "create_social_report", ["message", uuid(), "spam", null]),
    "alvo indisponível",
  );
  await expectError(
    "descrição acima de 1000 caracteres é negada",
    () => rpc(user1Client, "create_social_report", ["post", postA, "spam", "x".repeat(1001)]),
    "descrição excede o limite",
  );

  const reportComment = single(await rpc(user1Client, "create_social_report", ["comment", commentB, "harassment", null]));
  check("denúncia de comentário funciona por referência segura", reportComment?.status === "open");
  const reportProfile = single(await rpc(user1Client, "create_social_report", ["profile", providerB, "impersonation", null]));
  check("denúncia de perfil funciona por referência segura", reportProfile?.status === "open");

  // Retenção: remover o alvo não apaga a denúncia (referência preservada).
  await db.query(`delete from public.social_comments where id = $1`, [commentB]);
  const survived = (await db.query(
    `select count(*)::int as n from public.social_reports where target_kind = 'comment' and target_id = $1`,
    [commentB],
  )).rows[0].n;
  check("denúncia sobrevive à remoção do alvo (auditoria)", survived === 1);

  console.log("\n[privacidade do denunciante e do bloqueado]");
  const visibleToOthers = (await user2Client.query(
    `select count(*)::int as n from public.social_reports where reporter_id = $1`,
    [user1],
  )).rows[0].n;
  check("denúncias de outro autor são invisíveis por RLS", visibleToOthers === 0);
  const myReports = single(await rpc(user1Client, "get_my_social_reports", []));
  check(
    "denunciante confirma as próprias denúncias",
    (myReports?.items ?? []).length === 3,
    `obteve ${myReports?.items?.length}`,
  );
  const myReportsNoTargetLeak = (myReports?.items ?? []).every(
    (item) => item.reporterId === undefined,
  );
  check("confirmação não expõe identidade de terceiros", myReportsNoTargetLeak);
  const blockedSeesWho = (await ownerBClient.query(
    `select count(*)::int as n from public.social_blocks`,
  )).rows[0].n;
  check("bloqueado não descobre quem o bloqueou", blockedSeesWho === 0);
  const serviceQueue = (await serviceClient.query(
    `select count(*)::int as n from public.social_reports`,
  )).rows[0].n;
  check("fila de moderação é legível por service_role (#105)", serviceQueue === 4);
  await expectError(
    "anon não lê denúncias (negação por privilégio)",
    () => anonClient.query(`select count(*)::int as n from public.social_reports`),
    "permission denied for table",
  );

  console.log(`\nresultado segurança: ${passed} passaram, ${failed} falharam`);
} catch (error) {
  failed += 1;
  console.error("  FAIL erro não tratado no harness de segurança", error);
} finally {
  await Promise.allSettled(roleClients.map((client) => client.end()));
  if (db) await db.end().catch(() => undefined);
  if (admin) await admin.end().catch(() => undefined);
  await postgres.stop().catch(() => undefined);
}

process.exitCode = failed === 0 ? 0 : 1;
