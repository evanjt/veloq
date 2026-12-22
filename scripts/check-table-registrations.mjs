#!/usr/bin/env node
// A table added to the schema owes four registrations, each of which a Rust test checks only
// when the whole suite runs, so a missing one surfaces one run at a time:
//   owner     a declaration in persistence/tables.rs
//   clear     a `DELETE FROM` in persistence/activity/removal.rs, unless the table is Meta or Device
//   backup    a seeded row or a stated difference in persistence/tests/full_backup.rs
//   checksum  every migration file listed in tests/fixtures/migration_checksums.txt
// A new table is one the fresh-install golden holds and its last committed copy does not. Every
// missing piece is listed in one message.
//
// It reads the working tree on purpose: it opens the few named files of the schema and its goldens
// by path under `--root`, not a walk of tracked sources, and a root given for a test holds no index.
//
// Usage: node scripts/check-table-registrations.mjs [--root DIR]

import { execFileSync } from 'node:child_process';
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

const golden = join(root, CRATE, 'tests/fixtures/schema/fresh.txt');
if (!existsSync(golden)) fail('tests/fixtures/schema/fresh.txt is missing');
const tableNames = (text) => [...text.matchAll(/^table (\S+)/gm)].map((m) => m[1]);
const tables = tableNames(readFileSync(golden, 'utf8'));
// The committed copy is the previous golden. A root with no repository or no committed copy has no
// previous one, so it reports no new table.
let before = tables;
try {
  before = tableNames(
    execFileSync('git', ['-C', root, 'show', `HEAD:${CRATE}/tests/fixtures/schema/fresh.txt`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  );
} catch {
  // no previous golden
}
const added = tables.filter((t) => !before.includes(t));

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
