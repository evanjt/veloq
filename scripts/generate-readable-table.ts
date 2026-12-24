#!/usr/bin/env npx tsx
/**
 * Write the names the import's walk reads from the Rust table that owns them.
 *
 * Usage:
 *   npx tsx scripts/generate-readable-table.ts
 *   npx tsx scripts/generate-readable-table.ts --check   # exit 1 on drift
 */

import * as fs from 'fs';
import * as path from 'path';

import { trackedText } from './lib/indexedSources.mjs';
import { readRustReadable, renderReadable } from './lib/readableTable';

const REPO = path.resolve(__dirname, '..');
const RUST = 'modules/veloqrs/rust/veloq-import/src/walk.rs';
const OUT_REL = 'src/shared/native/readable.generated.json';

const CHECK = process.argv.includes('--check');
const source = CHECK
  ? (trackedText(REPO, RUST) ?? '')
  : fs.readFileSync(path.join(REPO, RUST), 'utf-8');
const rendered = renderReadable(readRustReadable(source));

if (CHECK) {
  if ((trackedText(REPO, OUT_REL) ?? '') === rendered) {
    console.log('The readable table is up to date with the walk.');
    process.exit(0);
  }
  console.error(`${OUT_REL} is behind walk.rs.`);
  console.error('Run: npm run config:readable');
  process.exit(1);
}

fs.writeFileSync(path.join(REPO, OUT_REL), rendered);
console.log(`Wrote ${OUT_REL}`);
