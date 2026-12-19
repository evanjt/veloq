#!/usr/bin/env node
// Every upgrade test compares its result with the fresh-install schema golden of the current
// version, `tests/fixtures/schema/v<N>_fresh.txt`. A schema version raised without writing that
// file passes every other commit check and fails only the migration tests, a batch later.
//
// It reads the working tree on purpose: it opens the few named files of the schema and its goldens
// by path under `--root`, not a walk of tracked sources, and a root given for a test holds no index.
//
// Usage: node scripts/check-schema-golden.mjs [--root DIR]

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const rootFlag = process.argv.indexOf('--root');
const root = rootFlag === -1 ? process.cwd() : process.argv[rootFlag + 1];

const CRATE = 'modules/veloqrs/rust/veloqrs';
const schemaFile = join(root, CRATE, 'src/persistence/schema.rs');

const source = readFileSync(schemaFile, 'utf8');
const match = /pub const SUPPORTED_SCHEMA_VERSION:\s*i32\s*=\s*(\d+)\s*;/.exec(source);
if (match === null) {
  console.error(
    `Schema golden guard: no SUPPORTED_SCHEMA_VERSION found in ${CRATE}/src/persistence/schema.rs`
  );
  process.exit(1);
}

// The migration tests name the file with the version padded to two digits.
const golden = `tests/fixtures/schema/v${match[1].padStart(2, '0')}_fresh.txt`;
if (!existsSync(join(root, CRATE, golden))) {
  console.error(
    `Schema version ${match[1]} has no golden: ${CRATE}/${golden} is missing.\n` +
      `Write it with: UPDATE_GOLDEN=1 cargo test -p veloqrs --test migration`
  );
  process.exit(1);
}
