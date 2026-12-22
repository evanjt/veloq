#!/usr/bin/env node
// Every upgrade test compares its result with the fresh-install schema golden,
// `tests/fixtures/schema/fresh.txt`, which stamps `user_version` with the number of migrations. The
// supported version is the length of the migration list, so two builds that each add a migration
// leave a golden stamped one short of the list. That passes every other commit check and fails
// only the migration tests, a batch later.
//
// It reads the working tree on purpose: it opens the few named files of the schema and its golden
// by path under `--root`, not a walk of tracked sources, and a root given for a test holds no index.
//
// Usage: node scripts/check-schema-golden.mjs [--root DIR]

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const rootFlag = process.argv.indexOf('--root');
const root = rootFlag === -1 ? process.cwd() : process.argv[rootFlag + 1];

const CRATE = 'modules/veloqrs/rust/veloqrs';
const schemaFile = join(root, CRATE, 'src/persistence/schema.rs');
const WRITE =
  'Write it with: UPDATE_GOLDEN=1 cargo test -p veloqrs --features synthetic --test migration';

const source = readFileSync(schemaFile, 'utf8');
const list = /const MIGRATION_SQL:[^=]*=\s*&\[([\s\S]*?)\];/.exec(source);
if (list === null) {
  console.error(
    `Schema golden guard: no MIGRATION_SQL found in ${CRATE}/src/persistence/schema.rs`
  );
  process.exit(1);
}
const count = (list[1].match(/include_str!/g) ?? []).length;

const golden = 'tests/fixtures/schema/fresh.txt';
if (!existsSync(join(root, CRATE, golden))) {
  console.error(`Schema golden guard: ${CRATE}/${golden} is missing.\n${WRITE}`);
  process.exit(1);
}
const stamp = /^user_version (\d+)$/m.exec(readFileSync(join(root, CRATE, golden), 'utf8'));
if (stamp === null || Number(stamp[1]) !== count) {
  console.error(
    `Schema golden guard: ${CRATE}/${golden} stamps user_version ${stamp?.[1] ?? 'nothing'} ` +
      `but MIGRATION_SQL lists ${count} migrations.\n${WRITE}`
  );
  process.exit(1);
}
