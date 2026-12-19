#!/usr/bin/env node
// A table added to the schema owes four registrations, each of which a Rust test checks only
// when the whole suite runs, so a missing one surfaces one run at a time:
//   owner     a declaration in persistence/tables.rs
//   clear     a `DELETE FROM` in persistence/activity/removal.rs, unless the table is Meta or Device
//   backup    a seeded row or a stated difference in persistence/tests/full_backup.rs
//   checksum  every migration file listed in tests/fixtures/migration_checksums.txt
// A new table is one the current fresh-install golden holds and the previous one does not. Every
// missing piece is listed in one message.
//
// It reads the working tree on purpose: it opens the few named files of the schema and its goldens
// by path under `--root`, not a walk of tracked sources, and a root given for a test holds no index.
//
// Usage: node scripts/check-table-registrations.mjs [--root DIR]

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const rootFlag = process.argv.indexOf('--root');
const root = rootFlag === -1 ? process.cwd() : process.argv[rootFlag + 1];
const CRATE = 'modules/veloqrs/rust/veloqrs';
const read = (rel) => readFileSync(join(root, CRATE, rel), 'utf8');

const fail = (message) => {
  console.error(`Table registrations guard: ${message}`);
  process.exit(1);
};

const version = /pub const SUPPORTED_SCHEMA_VERSION:\s*i32\s*=\s*(\d+)\s*;/.exec(
  read('src/persistence/schema.rs')
);
if (version === null) fail('no SUPPORTED_SCHEMA_VERSION found in src/persistence/schema.rs');
const current = Number(version[1]);

const goldenDir = join(root, CRATE, 'tests/fixtures/schema');
const goldenTables = (n) => {
  const file = join(goldenDir, `v${String(n).padStart(2, '0')}_fresh.txt`);
  if (!existsSync(file)) return null;
  return [...readFileSync(file, 'utf8').matchAll(/^table (\S+)/gm)].map((m) => m[1]);
};

const now = goldenTables(current);
if (now === null) fail(`tests/fixtures/schema has no golden for schema version ${current}`);
const previousVersions = readdirSync(goldenDir)
  .map((f) => /^v(\d+)_fresh\.txt$/.exec(f))
  .filter((m) => m !== null && Number(m[1]) < current)
  .map((m) => Number(m[1]));
const before =
  previousVersions.length === 0 ? now : (goldenTables(Math.max(...previousVersions)) ?? now);
const added = now.filter((t) => !before.includes(t));

const owners = read('src/persistence/tables.rs');
const removal = read('src/persistence/activity/removal.rs');
const backup = read('src/persistence/tests/full_backup.rs');

const problems = [];
for (const table of added) {
  if (!new RegExp(`"${table}"`).test(owners))
    problems.push(`${table}: no owner declared in src/persistence/tables.rs`);
  const survives = new RegExp(`"${table}",\\s*(Meta|Device)\\b`).test(owners);
  if (!survives && !new RegExp(`DELETE FROM ${table}\\b`).test(removal))
    problems.push(`${table}: not wiped by clear() in src/persistence/activity/removal.rs`);
  if (!new RegExp(`INTO ${table}\\b|"${table}"`).test(backup))
    problems.push(
      `${table}: no seeded row or stated difference in src/persistence/tests/full_backup.rs`
    );
}

const listed = new Set(
  read('tests/fixtures/migration_checksums.txt')
    .split('\n')
    .filter((l) => l !== '' && !l.startsWith('#'))
    .map((l) => l.split(/\s+/)[0])
);
for (const file of readdirSync(join(root, CRATE, 'src/migrations')).filter((f) =>
  f.endsWith('.sql')
))
  if (!listed.has(file)) problems.push(`${file}: not in tests/fixtures/migration_checksums.txt`);

if (problems.length > 0) {
  fail(
    `${problems.length} missing:\n  ${problems.join('\n  ')}\n` +
      `Write the checksums with: UPDATE_GOLDEN=1 cargo test -p veloqrs --test migration_checksums`
  );
}
