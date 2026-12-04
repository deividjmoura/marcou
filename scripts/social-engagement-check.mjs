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

  // Corrida determinística em invariantes, não em resultado exato (lição da
  // #202): dependendo da intercalação, o DELETE da segunda chamada pode esperar
  // o commit da primeira e remover a linha recém-criada — o resultado é 0 ou 1
  // reação, jamais duplicata, com o contador sempre reconciliado pelo trigger.
  const raceResults = await Promise.allSettled([
    raceClientA.query(`select public.toggle_social_reaction($1, 'like')`, [postP1]),
    raceClientB.query(`select public.toggle_social_reaction($1, 'like')`, [postP1]),
  ]);
  void raceResults;
  const doubleToggle = (await db.query(
    `select count(*)::int as n, (select like_count from public.social_posts where id = $1) as c
       from public.social_reactions where post_id = $1`,
    [postP1],
  )).rows[0];
  check(
    "toggles concorrentes não criam duplicatas e o contador converge",
    doubleToggle.n === doubleToggle.c && doubleToggle.n <= 1,
    `n=${doubleToggle.n} c=${doubleToggle.c}`,
  );
  if (doubleToggle.n === 1) {
    await expectError(
      "insert direto duplicado viola unicidade",
      () => user1Client.query(
        `insert into public.social_reactions (post_id, user_id, kind) values ($1, $2, 'like')`,
        [postP1, user1],
      ),
      "duplicate key value",
    );
  }

  // Estado determinístico para as verificações seguintes.
  await db.query(`delete from public.social_reactions where post_id = $1`, [postP1]);
  await db.query(`update public.social_posts set like_count = 0 where id = $1`, [postP1]);
  await rpc(user1Client, "toggle_social_reaction", [postP1, "like"]);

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

  console.log("\n[criação real de publicações (#91)]");
  const serviceAEngage = (
    await db.query(
      `insert into public.services (provider_id, name, duration_minutes, price_cents, deposit_cents, buffer_minutes, is_active)
       values ($1, 'Serviço Engage A', 60, 8000, 2000, 10, true) returning id`,
      [providerA],
    )
  ).rows[0].id;
  const serviceBOther = (
    await db.query(
      `insert into public.services (provider_id, name, duration_minutes, price_cents, is_active)
       values ($1, 'Serviço Engage B', 45, 5000, true) returning id`,
      [providerB],
    )
  ).rows[0].id;

  const myProvider = single(await rpc(ownerAClient, "get_my_social_provider", []));
  check(
    "get_my_social_provider devolve o perfil do titular com serviços ativos",
    myProvider?.providerId === providerA &&
      myProvider?.slug === "engage-a" &&
      Array.isArray(myProvider?.services) &&
      myProvider.services.some((service) => service.id === serviceAEngage),
    JSON.stringify(myProvider && { slug: myProvider.slug, services: myProvider.services?.length }),
  );
  const noProvider = single(await rpc(user1Client, "get_my_social_provider", []));
  check("conta sem perfil profissional devolve null", noProvider === null);
  await expectError(
    "anon não executa get_my_social_provider",
    () => anonClient.query(`select public.get_my_social_provider()`),
    "permission denied for function",
  );

  const createdTip = single(await rpc(ownerAClient, "create_social_post", [
    "tip",
    "Dica real de manutenção publicada pelo profissional no social",
    null,
    "cabelo",
  ]));
  check(
    "create_social_post publica tipo de texto com categoria válida",
    createdTip?.status === "published" && typeof createdTip?.postId === "string",
    JSON.stringify(createdTip),
  );
  const feedWithCreated = single(await anonClient.query(
    `select public.get_public_social_feed(null, null, 24) as out`,
  ));
  const createdInFeed = (feedWithCreated?.items ?? []).find((item) => item.id === createdTip?.postId);
  check(
    "post criado aparece no feed público com categoria e contadores zerados",
    createdInFeed?.categorySlug === "cabelo" && createdInFeed?.likeCount === 0,
    JSON.stringify(createdInFeed && { cat: createdInFeed.categorySlug }),
  );

  const createdService = single(await rpc(ownerAClient, "create_social_post", [
    "service",
    "Divulgação real do serviço vinculado ao agendamento",
    serviceAEngage,
    null,
  ]));
  check(
    "create_social_post aceita serviço do próprio prestador",
    createdService?.status === "published",
    JSON.stringify(createdService),
  );
  await expectError(
    "serviço de outro prestador é negado no vínculo",
    () => rpc(ownerAClient, "create_social_post", ["service", "Tentativa de vínculo com serviço alheio", serviceBOther, null]),
    "serviço não disponível para vínculo",
  );
  await expectError(
    "categoria inexistente é negada",
    () => rpc(ownerAClient, "create_social_post", ["tip", "Dica com categoria que não existe na taxonomia", null, "nao-existe"]),
    "categoria não encontrada",
  );
  await expectError(
    "legenda abaixo de 12 caracteres é negada",
    () => rpc(ownerAClient, "create_social_post", ["tip", "curta!", null, null]),
    "legenda deve ter entre",
  );
  await expectError(
    "legenda acima de 600 caracteres é negada",
    () => rpc(ownerAClient, "create_social_post", ["tip", "x".repeat(601), null, null]),
    "legenda deve ter entre",
  );
  await expectError(
    "tipo com mídia é negado até existir pipeline de upload (#84)",
    () => rpc(ownerAClient, "create_social_post", ["result", "Resultado precisa de imagem para ser criado", null, null]),
    "tipo não disponível sem mídia",
  );
  await expectError(
    "conta sem perfil profissional não cria publicação",
    () => rpc(user1Client, "create_social_post", ["tip", "Dica de uma conta que não é prestadora", null, null]),
    "perfil profissional não encontrado",
  );
  await expectError(
    "anon não cria publicação",
    () => anonClient.query(`select public.create_social_post('tip', 'Dica anônima de teste aqui', null, null)`),
    "permission denied for function",
  );

  const myPosts = single(await rpc(ownerAClient, "get_my_social_posts", []));
  check(
    "get_my_social_posts lista as próprias publicações com status",
    (myPosts?.items ?? []).some((item) => item.id === createdTip?.postId && item.status === "published"),
    JSON.stringify(myPosts?.items?.length),
  );

  const toDraft = single(await rpc(ownerAClient, "set_social_post_status", [createdTip?.postId, "draft"]));
  check("titular volta publicação a rascunho", toDraft?.status === "draft");
  const afterDraftFeed = single(await anonClient.query(
    `select public.get_public_social_feed(null, null, 24) as out`,
  ));
  check(
    "rascunho some do feed público",
    (afterDraftFeed?.items ?? []).every((item) => item.id !== createdTip?.postId),
  );
  const backToPublished = single(await rpc(ownerAClient, "set_social_post_status", [createdTip?.postId, "published"]));
  check("titular republica", backToPublished?.status === "published");
  await expectError(
    "status de moderação não é manipulável pelo titular",
    () => rpc(ownerAClient, "set_social_post_status", [createdTip?.postId, "pending"]),
    "status não disponível para o titular",
  );
  await expectError(
    "publicação de outro titular não é alterável",
    () => rpc(user1Client, "set_social_post_status", [createdTip?.postId, "draft"]),
    "publicação não encontrada",
  );

  console.log("\n[leituras de engajamento para a UI real (#93)]");
  const feedAsUser1 = single(await user1Client.query(
    `select public.get_public_social_feed(null, null, 12) as out`,
  ));
  const feedItemP2 = (feedAsUser1?.items ?? []).find((item) => item.id === postP2);
  check(
    "feed projeta contadores reais (likeCount/commentCount)",
    feedItemP2?.likeCount === 2 && feedItemP2?.commentCount === 1,
    JSON.stringify(feedItemP2 && { like: feedItemP2.likeCount, comment: feedItemP2.commentCount }),
  );
  check(
    "feed projeta providerId (follow/block/mute na UI)",
    typeof feedItemP2?.providerId === "string" && feedItemP2.providerId.length > 0,
  );

  const detailPost = single(await user1Client.query(
    `select public.get_public_social_post($1) as out`,
    [postP2],
  ));
  check(
    "get_public_social_post devolve o post publicado com contadores",
    detailPost?.id === postP2 && detailPost?.likeCount === 2 && detailPost?.commentCount === 1,
    JSON.stringify(detailPost && { id: detailPost.id }),
  );
  const detailMissing = single(await user1Client.query(
    `select public.get_public_social_post($1) as out`,
    [postDraft],
  ));
  check("get_public_social_post devolve null para rascunho", detailMissing === null);

  const commentsForViewer = single(await user1Client.query(
    `select public.get_public_social_comments($1, null, 20) as out`,
    [postP2],
  ));
  check(
    "comentários marcam mine apenas para o próprio autor",
    commentsForViewer?.items?.every((item) => item.mine === true) === true,
    JSON.stringify(commentsForViewer?.items),
  );
  const commentsForOther = single(await user2Client.query(
    `select public.get_public_social_comments($1, null, 20) as out`,
    [postP2],
  ));
  check(
    "comentário alheio não vem marcado como mine",
    commentsForOther?.items?.every((item) => item.mine === false) === true,
  );

  const authorPayload = single(await user1Client.query(
    `select public.get_public_social_author($1) as out`,
    ["engage-b"],
  ));
  check(
    "get_public_social_author devolve autor publicado e seus posts",
    authorPayload?.author?.slug === "engage-b" &&
      Array.isArray(authorPayload?.posts) &&
      authorPayload.posts.length >= 1,
    JSON.stringify(authorPayload?.author),
  );
  check(
    "autor do perfil traz providerId e categoria",
    typeof authorPayload?.author?.providerId === "string" &&
      typeof authorPayload?.author?.categorySlug === "string",
  );
  const authorHidden = single(await user1Client.query(
    `select public.get_public_social_author($1) as out`,
    ["engage-hidden"],
  ));
  check("autor não publicado devolve null", authorHidden === null);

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
