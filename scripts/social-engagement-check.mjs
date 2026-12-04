/**
 * Integração PostgreSQL do schema de engajamento social (Issue #90).
 *
 * Aplica todas as migrations em ordem em cluster efêmero e valida o
 * comportamento real de social_follows, social_reactions, social_saves e
 * social_comments: idempotência, RLS negativo entre contas, contadores
 * transacionais, exclusão lógica auditável, projeção pública mínima da RPC de
 * comentários e reconciliação exclusiva de service_role.
 *
 * Complementa (não substitui): privileges-check (matriz de grants),
 * rls-isolation-check (allowlists de EXECUTE/leituras públicas) e
 * social-foundation-check (fundação de rollout).
 *
 * Uso: node scripts/social-engagement-check.mjs
 */
import os from "node:os";
import path from "node:path";
import { readdir, readFile, rm } from "node:fs/promises";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { bootstrapStorageHarness } from "./storage-harness.mjs";

const { Client } = pg;
const PORT = 55452;
const PASSWORD = "marcou-engagement-test";
const DATABASE = "marcou_engagement";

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

const databaseDir = path.join(os.tmpdir(), "marcou-engagement-pg-data");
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
  const engagementTables = [
    "social_follows",
    "social_reactions",
    "social_saves",
    "social_comments",
  ];
  for (const table of engagementTables) {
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
        and tablename in ('social_follows','social_reactions','social_saves','social_comments')
        and (array['public','anon'] <@ roles::text[])`,
  )).rows;
  check("nenhuma política de engajamento concede leitura/escrita a anon", anonPolicies.length === 0);

  const counters = (await db.query(
    `select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'social_posts'
        and column_name in ('like_count','comment_count')
      order by column_name`,
  )).rows.map((row) => row.column_name);
  check(
    "social_posts recebe colunas de contador transacional",
    JSON.stringify(counters) === JSON.stringify(["comment_count", "like_count"]),
  );

  // ------------------------------------------------------------------ massa
  const uuid = () => crypto.randomUUID();
  const ownerA = uuid();
  const ownerB = uuid();
  const ownerHidden = uuid();
  const user1 = uuid();
  const user2 = uuid();
  await db.query(`insert into auth.users (id) values ($1), ($2), ($3), ($4), ($5)`, [
    ownerA,
    ownerB,
    ownerHidden,
    user1,
    user2,
  ]);
  await db.query(
    `insert into public.profiles (id, display_name, phone)
     values
       ($1, 'Prestador A', '47911112222'),
       ($2, 'Prestador B', '47922223333'),
       ($3, 'Prestador Oculto', '47933334444'),
       ($4, 'Cliente Um', '47944445555'),
       ($5, 'Cliente Dois', '47955556666')`,
    [ownerA, ownerB, ownerHidden, user1, user2],
  );

  const providerA = (
    await db.query(
      `insert into public.providers (owner_id, slug, display_name, timezone, is_published)
       values ($1, 'engage-a', 'Engage A', 'America/Sao_Paulo', true) returning id`,
      [ownerA],
    )
  ).rows[0].id;
  const providerB = (
    await db.query(
      `insert into public.providers (owner_id, slug, display_name, timezone, is_published)
       values ($1, 'engage-b', 'Engage B', 'America/Sao_Paulo', true) returning id`,
      [ownerB],
    )
  ).rows[0].id;
  const providerHidden = (
    await db.query(
      `insert into public.providers (owner_id, slug, display_name, timezone, is_published)
       values ($1, 'engage-hidden', 'Engage Oculto', 'America/Sao_Paulo', false) returning id`,
      [ownerHidden],
    )
  ).rows[0].id;

  const postP1 = (
    await db.query(
      `insert into public.social_posts (provider_id, kind, caption, status, published_at)
       values ($1, 'result', 'Resultado de instalação concluída com acabamento alinhado', 'published', now())
       returning id`,
      [providerA],
    )
  ).rows[0].id;
  const postDraft = (
    await db.query(
      `insert into public.social_posts (provider_id, kind, caption, status)
       values ($1, 'tip', 'Rascunho de dica de manutenção que ainda não foi publicado', 'draft')
       returning id`,
      [providerA],
    )
  ).rows[0].id;
  const postP2 = (
    await db.query(
      `insert into public.social_posts (provider_id, kind, caption, status, published_at)
       values ($1, 'portfolio', 'Trabalho de portfólio com antes e depois do ambiente', 'published', now())
       returning id`,
      [providerB],
    )
  ).rows[0].id;
  const postHiddenProvider = (
    await db.query(
      `insert into public.social_posts (provider_id, kind, caption, status, published_at)
       values ($1, 'news', 'Novidade de perfil cujo provider não está publicado', 'published', now())
       returning id`,
      [providerHidden],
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
  const anonClient = await asRole("anon");
  const serviceClient = await asRole("service_role");
  // Conexões dedicadas para corrida de inserção (não compartilham sessão).
  const raceClientA = await asRole("authenticated", user1);
  const raceClientB = await asRole("authenticated", user1);

  const rpc = (client, name, args) =>
    client.query(
      `select public.${name}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as out`,
      args,
    );
  const single = (result) => result.rows[0]?.out;

  console.log("\n[reações]");
  const like1 = single(await rpc(user1Client, "toggle_social_reaction", [postP1, "like"]));
  check("reação ativa com contador transacional", like1?.active === true && like1?.likeCount === 1, JSON.stringify(like1));
  const like2 = single(await rpc(user1Client, "toggle_social_reaction", [postP1, "like"]));
  check("repetição de reação desativa (toggle idempotente)", like2?.active === false && like2?.likeCount === 0, JSON.stringify(like2));

  await Promise.all([
    raceClientA.query(`select public.toggle_social_reaction($1, 'like')`, [postP1]),
    raceClientB.query(`select public.toggle_social_reaction($1, 'like')`, [postP1]),
  ]);
  const doubleToggle = (await db.query(
    `select count(*)::int as n, (select like_count from public.social_posts where id = $1) as c
       from public.social_reactions where post_id = $1`,
    [postP1],
  )).rows[0];
  check("toggles concorrentes deixam exatamente 1 reação e contador 1", doubleToggle.n === 1 && doubleToggle.c === 1, `n=${doubleToggle.n} c=${doubleToggle.c}`);

  await expectError(
    "insert direto duplicado viola unicidade",
    () => user1Client.query(
      `insert into public.social_reactions (post_id, user_id, kind) values ($1, $2, 'like')`,
      [postP1, user1],
    ),
    "duplicate key value",
  );

  const ownerLike = single(await rpc(ownerAClient, "toggle_social_reaction", [postP1, "like"]));
  check("autor pode reagir à própria publicação", ownerLike?.active === true && ownerLike?.likeCount === 2);
  await rpc(ownerAClient, "toggle_social_reaction", [postP1, "like"]);

  await expectError(
    "reação em rascunho é negada pela RPC",
    () => rpc(user1Client, "toggle_social_reaction", [postDraft, "like"]),
    "não disponível",
  );
  await expectError(
    "reação em post de provider não publicado é negada pela RPC",
    () => rpc(user1Client, "toggle_social_reaction", [postHiddenProvider, "like"]),
    "não disponível",
  );
  await expectError(
    "tipo de reação fora do catálogo é negado",
    () => rpc(user1Client, "toggle_social_reaction", [postP1, "celebrate"]),
    "não suportado",
  );
  await expectError(
    "insert direto de reação em rascunho viola RLS",
    () => user2Client.query(
      `insert into public.social_reactions (post_id, user_id, kind) values ($1, $2, 'like')`,
      [postDraft, user2],
    ),
    "row-level security",
  );
  await expectError(
    "anon não executa toggle_social_reaction",
    () => anonClient.query(`select public.toggle_social_reaction($1, 'like')`, [postP1]),
    "permission denied for function",
  );
  await db.query(`delete from public.social_reactions where post_id = $1`, [postP1]);

  console.log("\n[salvos]");
  const save1 = single(await rpc(user1Client, "toggle_social_save", [postP1]));
  check("salvar publicação ativa estado privado", save1?.saved === true);
  const savesOfUser1AsUser2 = (await user2Client.query(
    `select count(*)::int as n from public.social_saves`,
  )).rows[0].n;
  check("salvos de outra conta são invisíveis por RLS", savesOfUser1AsUser2 === 0);
  await expectError(
    "salvar rascunho é negado pela RPC",
    () => rpc(user1Client, "toggle_social_save", [postDraft]),
    "não disponível",
  );
  const saveOff = single(await rpc(user1Client, "toggle_social_save", [postP1]));
  check("repetição de salvar desativa", saveOff?.saved === false);
  await expectError(
    "anon não lê social_saves",
    () => anonClient.query(`select count(*) from public.social_saves`),
    "permission denied for table",
  );

  console.log("\n[comentários]");
  const c1 = single(await rpc(user1Client, "add_social_comment", [postP1, "Trabalho ficou excelente, parabéns pelo resultado final"]));
  check("comentário criado com contador", c1?.commentCount === 1 && typeof c1?.commentId === "string");
  const comment1 = c1?.commentId;

  await expectError(
    "comentário vazio é negado",
    () => rpc(user2Client, "add_social_comment", [postP1, "   "]),
    "entre 1 e 600",
  );
  await expectError(
    "comentário acima de 600 caracteres é negado",
    () => rpc(user2Client, "add_social_comment", [postP1, "x".repeat(601)]),
    "entre 1 e 600",
  );
  await expectError(
    "comentário em rascunho é negado pela RPC",
    () => rpc(user2Client, "add_social_comment", [postDraft, "Tentativa de comentário em rascunho"]),
    "não disponível",
  );
  await expectError(
    "insert direto com status não visível viola RLS",
    () => user2Client.query(
      `insert into public.social_comments (post_id, user_id, body, status)
       values ($1, $2, 'Tentativa de inserir comentário já removido', 'removed_by_user')`,
      [postP1, user2],
    ),
    "row-level security",
  );

  const visibleAsUser2 = (await user2Client.query(
    `select count(*)::int as n from public.social_comments`,
  )).rows[0].n;
  check("comentários de terceiros invisíveis por RLS direto", visibleAsUser2 === 0);

  const page1 = single(await anonClient.query(
    `select public.get_public_social_comments($1, null, 20) as out`,
    [postP1],
  ));
  check(
    "RPC pública retorna comentário com projeção mínima",
    page1?.items?.length === 1 &&
      page1.items[0].body === "Trabalho ficou excelente, parabéns pelo resultado final" &&
      page1.items[0].authorName === "Cliente Um" &&
      page1.items[0].userId === undefined &&
      !("status" in page1.items[0]),
    JSON.stringify(page1),
  );

  const c2 = single(await rpc(user2Client, "add_social_comment", [postP1, "Concordo, o acabamento ficou muito bem executado"]));
  const c3 = single(await rpc(user1Client, "add_social_comment", [postP1, "Obrigado! Ficamos à disposição para novos projetos"]));
  check("contador acompanha novos comentários", c3?.commentCount === 3);
  const page2 = single(await anonClient.query(
    `select public.get_public_social_comments($1, $2, 2) as out`,
    [postP1, page1.items[0].id],
  ));
  check(
    "paginação por cursor avança sem repetir itens",
    page2?.items?.length === 2 && page2.items[0].id === c2?.commentId,
    JSON.stringify(page2),
  );
  const pageInvalid = single(await anonClient.query(
    `select public.get_public_social_comments($1, $2, 20) as out`,
    [postP1, uuid()],
  ));
  check("cursor inválido volta para a primeira página", pageInvalid?.items?.length === 3);
  const pageDraft = single(await anonClient.query(
    `select public.get_public_social_comments($1, null, 20) as out`,
    [postDraft],
  ));
  check(
    "post indisponível devolve página vazia sem revelar existência",
    pageDraft?.items?.length === 0 && pageDraft?.hasMore === false,
  );

  await expectError(
    "terceiro não remove comentário alheio",
    () => rpc(user2Client, "remove_social_comment", [comment1]),
    "não disponível",
  );
  const foreignEdit = await user2Client.query(
    `update public.social_comments set body = 'Editado por terceiro' where id = $1`,
    [comment1],
  );
  check("terceiro não edita comentário alheio por RLS", foreignEdit.rowCount === 0);

  const removed = single(await rpc(user1Client, "remove_social_comment", [comment1]));
  check(
    "remoção pelo autor é lógica e decrementa contador",
    removed?.commentCount === 2,
    JSON.stringify(removed),
  );
  const persisted = (await db.query(
    `select status from public.social_comments where id = $1`,
    [comment1],
  )).rows[0]?.status;
  check("linha removida permanece auditável", persisted === "removed_by_user");

  // Caminho de moderação (service_role) e tentativa do autor de reverter.
  const moderated = (await db.query(
    `update public.social_comments
        set status = 'removed_by_moderation', updated_at = now()
      where id = $1
      returning id`,
    [c2?.commentId],
  )).rows;
  check("moderação remove comentário via service_role", moderated.length === 1);
  const counterAfterModeration = (await db.query(
    `select comment_count from public.social_posts where id = $1`,
    [postP1],
  )).rows[0]?.comment_count;
  check("contador reflete remoção moderada", counterAfterModeration === 1);
  const authorRevival = await user1Client.query(
    `update public.social_comments set status = 'visible' where id = $1`,
    [c2?.commentId],
  );
  check(
    "autor não reverte remoção moderada (linha fica invisível para ele)",
    authorRevival.rowCount === 0,
  );
  const moderatedStatus = (await db.query(
    `select status from public.social_comments where id = $1`,
    [c2?.commentId],
  )).rows[0]?.status;
  check("estado moderado permanece intacto", moderatedStatus === "removed_by_moderation");

  console.log("\n[follows]");
  const follow1 = single(await rpc(user1Client, "toggle_social_follow", [providerA]));
  check("seguir perfil publicado ativa vínculo", follow1?.following === true && follow1?.followerCount === 1);
  const followOff = single(await rpc(user1Client, "toggle_social_follow", [providerA]));
  check("repetição de seguir desativa", followOff?.following === false && followOff?.followerCount === 0);

  await user1Client.query(`select public.toggle_social_follow($1)`, [providerA]);
  const follow2 = single(await rpc(user2Client, "toggle_social_follow", [providerA]));
  check("segundo seguidor vê contagem agregada", follow2?.following === true && follow2?.followerCount === 2);
  await user1Client.query(`select public.toggle_social_follow($1)`, [providerA]);
  const afterLeave = single(await rpc(user2Client, "toggle_social_follow", [providerA]));
  check("deixar de seguir devolve contagem", afterLeave?.following === false && afterLeave?.followerCount === 0);

  await expectError(
    "seguir a próprio perfil é negado",
    () => rpc(ownerAClient, "toggle_social_follow", [providerA]),
    "não disponível",
  );
  await expectError(
    "seguir provider não publicado é negado",
    () => rpc(user1Client, "toggle_social_follow", [providerHidden]),
    "não disponível",
  );
  await expectError(
    "seguir provider inexistente é negado",
    () => rpc(user1Client, "toggle_social_follow", [uuid()]),
    "não disponível",
  );
  await expectError(
    "insert direto duplicado de follow viola unicidade",
    () => {
      return (async () => {
        await user1Client.query(
          `insert into public.social_follows (follower_id, provider_id) values ($1, $2)`,
          [user1, providerB],
        );
        await user1Client.query(
          `insert into public.social_follows (follower_id, provider_id) values ($1, $2)`,
          [user1, providerB],
        );
      })();
    },
    "duplicate key value",
  );
  await expectError(
    "anon não executa toggle_social_follow",
    () => anonClient.query(`select public.toggle_social_follow($1)`, [providerA]),
    "permission denied for function",
  );

  console.log("\n[follows: listas e estado]");
  // Massa: user1 e user2 seguem providerA; ownerB (provider publicado
  // próprio) e ownerHidden (provider não publicado) também seguem providerA.
  const ownerBClient = await asRole("authenticated", ownerB);
  await rpc(user1Client, "toggle_social_follow", [providerA]);
  await rpc(user2Client, "toggle_social_follow", [providerA]);
  await rpc(ownerBClient, "toggle_social_follow", [providerA]);
  await db.query(
    `insert into public.social_follows (follower_id, provider_id) values ($1, $2)`,
    [ownerHidden, providerA],
  );

  const stateAnon = single(await anonClient.query(
    `select public.get_social_follow_state($1) as out`,
    [providerA],
  ));
  check(
    "estado para visitante: sem follow e contagem real",
    stateAnon?.following === false && stateAnon?.followerCount === 4,
    JSON.stringify(stateAnon),
  );
  const stateUser1 = single(await rpc(user1Client, "get_social_follow_state", [providerA]));
  check(
    "estado para seguidor autenticado",
    stateUser1?.following === true && stateUser1?.followerCount === 4,
  );
  const stateHidden = single(await anonClient.query(
    `select public.get_social_follow_state($1) as out`,
    [providerHidden],
  ));
  check(
    "estado de provider não publicado não revela existência",
    stateHidden?.following === false && stateHidden?.followerCount === 0,
  );

  const followersPage1 = single(await anonClient.query(
    `select public.get_public_provider_followers($1, null, 2) as out`,
    [providerA],
  ));
  check(
    "lista pública de seguidores: projeção mínima e sem uuid de conta",
    followersPage1?.items?.length === 2 &&
      followersPage1?.followerCount === 4 &&
      followersPage1.items.every(
        (item) =>
          item.followerId === undefined &&
          !("userId" in item) &&
          typeof item.displayName === "string" &&
          /^[0-9a-f]{32}$/.test(String(item.cursor)),
      ),
    JSON.stringify(followersPage1),
  );

  const followersPage2 = single(await anonClient.query(
    `select public.get_public_provider_followers($1, $2, 2) as out`,
    [providerA, followersPage1.items[1].cursor],
  ));
  const allFollowerItems = [...followersPage1.items, ...(followersPage2?.items ?? [])];
  const cursors = allFollowerItems.map((item) => item.cursor);
  check(
    "paginação por cursor opaco avança sem repetir",
    followersPage2?.hasMore === false &&
      allFollowerItems.length === 4 &&
      new Set(cursors).size === 4,
    JSON.stringify(followersPage2),
  );
  check(
    "seguidor com provider publicado mostra marca pública própria",
    allFollowerItems.some(
      (item) => item.providerSlug === "engage-b" && item.displayName === "Engage B",
    ),
  );
  check(
    "seguidor sem perfil publicado aparece sem slug de provider",
    allFollowerItems.some(
      (item) => item.providerSlug === null && item.displayName === "Prestador Oculto",
    ),
  );

  const followersInvalid = single(await anonClient.query(
    `select public.get_public_provider_followers($1, 'cursor-adulterado', 20) as out`,
    [providerA],
  ));
  check("cursor inválido volta para a primeira página", followersInvalid?.items?.length === 4);

  const followersHidden = single(await anonClient.query(
    `select public.get_public_provider_followers($1, null, 20) as out`,
    [providerHidden],
  ));
  check(
    "seguidores de provider não publicado → página vazia sem revelar",
    followersHidden?.items?.length === 0 && followersHidden?.followerCount === 0,
  );

  await expectError(
    "anon não executa get_account_following",
    () => anonClient.query(`select public.get_account_following(null, 20)`),
    "permission denied for function",
  );

  const followingUser1 = single(await rpc(user1Client, "get_account_following", [null, 20]));
  check(
    "lista privada seguindo traz apenas o próprio vínculo",
    followingUser1?.items?.length === 2 &&
      followingUser1.items.every(
        (item) =>
          ["engage-a", "engage-b"].includes(item.slug) && item.isPublished === true,
      ),
    JSON.stringify(followingUser1),
  );
  const followingUser2 = single(await rpc(user2Client, "get_account_following", [null, 20]));
  check(
    "seguindo de outra conta não vaza (só os próprios)",
    followingUser2?.items?.length === 1 &&
      followingUser2.items[0]?.slug === "engage-a",
    JSON.stringify(followingUser2),
  );

  console.log("\n[segurança: bloqueio, silêncio e denúncia]");
  await expectError(
    "bloquear a si mesmo é recusado pela RPC",
    () => rpc(user1Client, "block_social_account", [user1]),
    "conta inválida",
  );
  await expectError(
    "bloquear conta inexistente é recusado",
    () => rpc(user1Client, "block_social_account", [uuid()]),
    "conta não encontrada",
  );
  await expectError(
    "insert direto de auto-bloqueio viola constraint",
    () => user1Client.query(
      `insert into public.social_blocks (blocker_id, blocked_id) values ($1, $1)`,
      [user1],
    ),
    "social_blocks_no_self",
  );

  // user1 bloqueia ownerA (dono de providerA): follow existente some,
  // reação e comentário em post de providerA passam a ser recusados.
  await rpc(user1Client, "toggle_social_follow", [providerA]);
  const block1 = single(await rpc(user1Client, "block_social_account", [ownerA]));
  check("bloqueio idempotente confirmado", block1?.blocked === true);
  await rpc(user1Client, "block_social_account", [ownerA]);
  const followAfterBlock = (await user1Client.query(
    `select count(*)::int as n from public.social_follows
      where follower_id = $1 and provider_id = $2`,
    [user1, providerA],
  )).rows[0].n;
  check("bloqueio remove follow existente entre as partes", followAfterBlock === 0);
  await expectError(
    "bloqueado não segue o perfil do par",
    () => rpc(user1Client, "toggle_social_follow", [providerA]),
    "não disponível",
  );
  await expectError(
    "bloqueado não reage em publicação do par",
    () => rpc(user1Client, "toggle_social_reaction", [postP1, "like"]),
    "não disponível",
  );
  await expectError(
    "bloqueado não comenta em publicação do par",
    () => rpc(user1Client, "add_social_comment", [postP1, "Tentativa de comentário durante bloqueio"]),
    "não disponível",
  );
  await expectError(
    "insert direto de reação entre pares bloqueados viola RLS",
    () => user1Client.query(
      `insert into public.social_reactions (post_id, user_id, kind) values ($1, $2, 'like')`,
      [postP1, user1],
    ),
    "row-level security",
  );

  // Par entre dois providers: ownerB bloqueia ownerA — enforcement nos dois
  // sentidos (A não age no conteúdo de B, B não age no conteúdo de A).
  await rpc(ownerBClient, "block_social_account", [ownerA]);
  await expectError(
    "bloqueio em qualquer direção impede reação (B → conteúdo de A)",
    () => rpc(ownerBClient, "toggle_social_reaction", [postP1, "like"]),
    "não disponível",
  );
  await expectError(
    "bloqueio em qualquer direção impede reação (A → conteúdo de B)",
    () => rpc(ownerAClient, "toggle_social_reaction", [postP2, "like"]),
    "não disponível",
  );
  await rpc(ownerBClient, "unblock_social_account", [ownerA]);
  const unblock1 = single(await rpc(user1Client, "unblock_social_account", [ownerA]));
  check("desbloqueio devolve estado não bloqueado", unblock1?.blocked === false);
  const reactAfterUnblock = single(await rpc(user1Client, "toggle_social_reaction", [postP1, "like"]));
  check("após desbloqueio a reação volta a funcionar", reactAfterUnblock?.active === true);
  await rpc(user1Client, "toggle_social_reaction", [postP1, "like"]);

  // Silêncio: NÃO restringe ações do outro; é privado do próprio titular.
  const mute1 = single(await rpc(user1Client, "mute_social_account", [ownerB]));
  check("silêncio confirmado", mute1?.muted === true);
  await rpc(user1Client, "mute_social_account", [ownerB]);
  const reactWhileMuted = single(await rpc(user1Client, "toggle_social_reaction", [postP2, "like"]));
  check("silêncio não restringe ações do silenciado (contrato)", reactWhileMuted?.active === true);
  await rpc(user1Client, "toggle_social_reaction", [postP2, "like"]);
  const mutesOfUser1AsUser2 = (await user2Client.query(
    `select count(*)::int as n from public.social_mutes`,
  )).rows[0].n;
  check("silêncios de outra conta são invisíveis por RLS", mutesOfUser1AsUser2 === 0);
  await expectError(
    "silenciar a si mesmo é recusado",
    () => rpc(user1Client, "mute_social_account", [user1]),
    "conta inválida",
  );
  const unmute1 = single(await rpc(user1Client, "unmute_social_account", [ownerB]));
  check("remoção do silêncio confirmada", unmute1?.muted === false);

  // Denúncia: única por (denunciante, post); anonimato por construção.
  await expectError(
    "denúncia de rascunho é recusada",
    () => rpc(user1Client, "report_social_post", [postDraft, "spam", null]),
    "não disponível",
  );
  await expectError(
    "motivo fora do catálogo é recusado",
    () => rpc(user1Client, "report_social_post", [postP2, "nao-gosto", null]),
    "motivo de denúncia não suportado",
  );
  await expectError(
    "detalhes acima de 500 caracteres são recusados",
    () => rpc(user1Client, "report_social_post", [postP2, "spam", "x".repeat(501)]),
    "entre 1 e 500",
  );
  const report1 = single(await rpc(user1Client, "report_social_post", [postP2, "spam", "Conteúdo repetido várias vezes hoje"]));
  check(
    "denúncia criada com confirmação",
    typeof report1?.reportId === "string" && report1?.alreadyReported === false,
    JSON.stringify(report1),
  );
  const report2 = single(await rpc(user2Client, "report_social_post", [postP2, "harassment", null]));
  const reportDup = single(await rpc(user1Client, "report_social_post", [postP2, "spam", null]));
  check(
    "denúncia repetida é idempotente (mesmo id, sem segunda linha)",
    reportDup?.alreadyReported === true && reportDup?.reportId === report1?.reportId,
    JSON.stringify(reportDup),
  );
  const reportRow = (await db.query(
    `select reported_provider_id, reporter_id, status from public.social_reports
      where id = $1`,
    [report1?.reportId],
  )).rows[0];
  check(
    "provider denunciado derivado no servidor",
    reportRow?.reported_provider_id === providerB && reportRow?.status === "open",
    JSON.stringify(reportRow),
  );
  check("denunciante de outra denúncia é independente", report2?.reportId !== report1?.reportId);
  const totalReports = (await db.query(
    `select count(*)::int as n from public.social_reports where post_id = $1`,
    [postP2],
  )).rows[0].n;
  check("uma denúncia por usuário/post (duas contas, duas linhas)", totalReports === 2);

  await expectError(
    "authenticated não lê a fila de denúncias",
    () => user1Client.query(`select count(*) from public.social_reports`),
    "permission denied for table",
  );
  await expectError(
    "anon não cria denúncia",
    () => anonClient.query(`select public.report_social_post($1, 'spam', null)`, [postP2]),
    "permission denied for function",
  );
  await expectError(
    "anon não insere denúncia direta",
    () => anonClient.query(
      `insert into public.social_reports (reporter_id, post_id, reason) values ($1, $2, 'spam')`,
      [user1, postP2],
    ),
    "permission denied for table",
  );
  const queueView = (await serviceClient.query(
    `select reporter_id, status, reason from public.social_reports order by created_at`,
  )).rows;
  check(
    "fila de denúncias exclusiva de service_role (2 abertas)",
    queueView.length === 2 &&
      queueView.every((row) => row.status === "open"),
    JSON.stringify(queueView),
  );

  console.log("\n[contadores e reconciliação]");
  await rpc(user1Client, "toggle_social_reaction", [postP2, "like"]);
  await rpc(user2Client, "toggle_social_reaction", [postP2, "like"]);
  await rpc(user1Client, "add_social_comment", [postP2, "Portfólio impressionante, parabéns pela execução"]);
  await db.query(`update public.social_posts set like_count = 99, comment_count = 7 where id = $1`, [postP2]);
  const recalculated = single(await serviceClient.query(
    `select public.recalculate_social_post_counters($1) as out`,
    [postP2],
  ));
  check(
    "reconciliação service_role restaura contadores reais",
    recalculated?.likeCount === 2 && recalculated?.commentCount === 1,
    JSON.stringify(recalculated),
  );
  await expectError(
    "authenticated não executa reconciliação",
    () => user1Client.query(`select public.recalculate_social_post_counters($1)`, [postP2]),
    "permission denied for function",
  );

  const stillVisible = single(await anonClient.query(
    `select public.get_public_social_comments($1, null, 20) as out`,
    [postP2],
  ));
  check(
    "projeção pública só traz comentários visíveis",
    stillVisible?.items?.length === 1,
  );

  console.log(`\nresultado engagement: ${passed} passaram, ${failed} falharam`);
} catch (error) {
  failed += 1;
  console.error("  FAIL erro não tratado no harness de engajamento", error);
} finally {
  await Promise.allSettled(roleClients.map((client) => client.end()));
  if (db) await db.end().catch(() => undefined);
  if (admin) await admin.end().catch(() => undefined);
  await postgres.stop().catch(() => undefined);
}

process.exitCode = failed === 0 ? 0 : 1;
