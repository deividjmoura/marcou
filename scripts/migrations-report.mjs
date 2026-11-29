#!/usr/bin/env node
/**
 * Relatório local das migrations (somente leitura, sem rede).
 *
 * Por que existe: ao aplicar migrations em staging/produção é preciso comparar
 * o que está no repositório com o que está em
 * `supabase_migrations.schema_migrations` (coluna `version`). Este script
 * imprime a lista ordenada, o prefixo numérico (a "version" registrada pelo
 * Supabase CLI) e um digest curto de cada arquivo, para que o operador saiba
 * exatamente o que está aplicando e possa provar que o conteúdo não mudou.
 *
 * Uso:
 *   node scripts/migrations-report.mjs            # tabela legível
 *   node scripts/migrations-report.mjs --json     # saída para automação
 *   node scripts/migrations-report.mjs --last 5   # só as N mais recentes
 *   node scripts/migrations-report.mjs --strict   # falha em prefixo duplicado
 *
 * Nada é executado no banco. Nenhuma credencial é lida.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = join(root, "supabase", "migrations");

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const strict = args.includes("--strict");
const lastIndex = args.indexOf("--last");
const last =
  lastIndex >= 0 && args[lastIndex + 1] ? Number.parseInt(args[lastIndex + 1], 10) : 0;

function versionOf(fileName) {
  const match = /^(\d+)_/.exec(fileName);
  return match ? match[1] : null;
}

let entries;
try {
  entries = readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .map((name) => {
      const full = join(migrationsDir, name);
      const source = readFileSync(full, "utf8");
      const digest = createHash("sha256").update(source).digest("hex").slice(0, 12);
      return {
        file: name,
        version: versionOf(name),
        digest,
        bytes: statSync(full).size,
        lines: source.split("\n").length,
      };
    })
    // A ordem de aplicação do Supabase CLI é a ordem lexicográfica do nome.
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
} catch (error) {
  console.error(`não foi possível ler ${relative(root, migrationsDir)}: ${error.message}`);
  process.exitCode = 1;
  process.exit();
}

const duplicates = new Map();
for (const entry of entries) {
  const key = entry.version ?? entry.file;
  duplicates.set(key, (duplicates.get(key) ?? 0) + 1);
}
const repeated = [...duplicates.entries()].filter(([, count]) => count > 1);
const visible = last > 0 ? entries.slice(-last) : entries;

if (asJson) {
  console.log(
    JSON.stringify(
      {
        directory: relative(root, migrationsDir),
        total: entries.length,
        duplicates: repeated.map(([version, count]) => ({ version, count })),
        migrations: visible,
      },
      null,
      2,
    ),
  );
} else {
  console.log(`[migrations] ${relative(root, migrationsDir)} — ${entries.length} arquivo(s)\n`);
  console.log("  #   versão          digest        linhas  arquivo");
  const offset = last > 0 ? entries.length - visible.length : 0;
  visible.forEach((entry, index) => {
    const position = String(index + 1 + offset).padStart(3, " ");
    const version = String(entry.version ?? "?").padEnd(14, " ");
    const lines = String(entry.lines).padStart(6, " ");
    console.log(`  ${position}  ${version}  ${entry.digest}  ${lines}  ${entry.file}`);
  });

  if (repeated.length > 0) {
    console.log("\n[atenção] prefixo numérico repetido (ordem de aplicação ambígua):");
    for (const [version, count] of repeated) {
      console.log(`  - ${version} aparece ${count}×`);
    }
  } else {
    console.log("\n[ok] nenhum prefixo numérico duplicado");
  }

  console.log(
    "\nPróximo passo: compare `versão` com `select version from supabase_migrations.schema_migrations order by version;`\n" +
      "no projeto de destino antes de aplicar (ver docs/RUNBOOK-MIGRATIONS-STAGING.md).",
  );
}

if (strict && repeated.length > 0) {
  process.exitCode = 1;
}
