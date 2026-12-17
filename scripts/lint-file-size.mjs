#!/usr/bin/env node
// Two kinds of file that are read in pieces and changed by guesswork once they grow.
//
// A Rust engine file that holds removal, linking and transactions in thousands of lines. The
// TypeScript tree has a file-size rule; this is the one for the engine. A file's size is its
// production lines: non-blank lines with every `#[cfg(test)]` item cut out, and sibling test
// modules (a `tests/` directory or a `tests.rs`) left out whole. The ceiling is 1,500, and a file
// at or under it is not listed, so a split that brings one under removes its entry.
//
// A route file under `src/app`, which names a screen and hands it its params. The screen lives in
// its feature, where it can be read and tested without the router. Every `.tsx` there other than a
// `_layout.tsx` is listed with its line count, so a new route is recorded and a route cannot grow.
//
// Each listed file is held to the count in its baseline under `scripts/baselines/`,
// `rust-file-size-baseline.json` or `route-file-size-baseline.json`: a file the baseline never
// listed fails, a listed file that has grown fails, and one that has shrunk or gone fails until
// the baseline is lowered, so the ground a split takes stays taken. `--write` records the tree.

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
const ROUTE_BASELINE_FILE = flagValue(
  '--route-baseline',
  join(HERE, 'baselines', 'route-file-size-baseline.json')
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

const rustStatus = fileCountRatchet({
  counts,
  baselineFile: resolve(BASELINE_FILE),
  label: 'Rust file size guard',
  header: [
    `A Rust file past ${CEILING} production lines, or one that has grown. Split it by`,
    'concern into a directory module rather than adding to it.',
    '',
  ],
  writeCommand: 'npm run guard -- lint:file-size --write',
});

const routeCounts = {};
for (const [rel, bytes] of treeSources(ROOT, ['src/app'])) {
  if (!rel.endsWith('.tsx') || rel.endsWith('/_layout.tsx')) continue;
  routeCounts[rel] = bytes.toString('utf8').split('\n').length - 1;
}

const routeStatus = fileCountRatchet({
  counts: routeCounts,
  baselineFile: resolve(ROUTE_BASELINE_FILE),
  label: 'Route file size guard',
  header: [
    'A route file that has grown, or a new one. Keep a route to its params and its screen,',
    'with the screen under its feature. A new thin route is recorded with the command below.',
    '',
  ],
  writeCommand: 'npm run guard -- lint:file-size --write',
});

process.exit(Math.max(rustStatus, routeStatus));
