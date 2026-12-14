#!/usr/bin/env node
// A Rust file that holds removal, linking and transactions in thousands of lines is read in
// pieces and changed by guesswork. The TypeScript tree has a file-size rule; this is the one
// for the engine.
//
// A file's size is its production lines: non-blank lines with every `#[cfg(test)]` item cut
// out, and sibling test modules (a `tests/` directory or a `tests.rs`) left out whole. The
// ceiling is 1,500. A ratchet holds each file over it to the count in
// `scripts/baselines/rust-file-size-baseline.json`: a file the baseline never listed fails,
// a listed file that has grown fails, and one that has shrunk fails until the baseline is
// lowered, so the ground a split takes stays taken. A file at or under the ceiling is not
// listed, and a split that brings one under removes its entry.

import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { treeSources } from './lib/indexedSources.mjs';
import { withoutTestItems } from './lib/rustTestItems.mjs';
import { fileCountRatchet } from './lib/baselineRatchet.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const flagValue = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : process.argv[i + 1];
};

const ROOT = guardRoot(import.meta.url);
const BASELINE_FILE = flagValue(
  '--baseline',
  join(HERE, 'baselines', 'rust-file-size-baseline.json')
);
const CEILING = Number(flagValue('--ceiling', '1500'));
const SRC = join(ROOT, 'modules/veloqrs/rust/veloqrs/src');

const counts = {};
for (const [rel, bytes] of treeSources(ROOT, [relative(ROOT, SRC)])) {
  if (!rel.endsWith('.rs')) continue;
  if (rel.includes('/tests/') || rel.endsWith('/tests.rs')) continue;
  const production = withoutTestItems(bytes.toString('utf8'))
    .split('\n')
    .filter((line) => line.trim() !== '').length;
  if (production > CEILING) counts[rel] = production;
}

process.exit(
  fileCountRatchet({
    counts,
    baselineFile: resolve(BASELINE_FILE),
    label: 'Rust file size guard',
    header: [
      `A Rust file past ${CEILING} production lines, or one that has grown. Split it by`,
      'concern into a directory module rather than adding to it.',
      '',
    ],
    writeCommand: 'npm run guard -- lint:rust-file-size --write',
  })
);
