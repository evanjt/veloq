#!/usr/bin/env node
// The app has one empty state, `EmptyState` in `src/shared/ui/EmptyState.tsx`,
// with a `screen`, a `compact` and an `inline` form. Before it had the inline
// form, every card and chart drew its own empty line under a local style key,
// at its own size and spacing, and the same missing data read differently on
// each screen.
//
// So this refuses a new style key named for an empty state outside
// `src/shared/ui`: `emptyText`, `emptyHint`, `emptyContainer`, `emptyTitle` or
// `emptySubtitle`, with any suffix (`emptyTextDark`). It is a ratchet, the shape
// `lint-hand-rolled-buttons.mjs` uses. `scripts/baselines/empty-state-style-baseline.json`
// holds the count each file still carries. A file above its baseline fails, a
// file the baseline never listed fails, and a file the tree has already beaten
// fails with the number to paste back, so the list only falls.
//
// Not counted: `src/shared/ui/`, where the empty state is built; and tests.

import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { treeView } from './lib/indexedSources.mjs';
import { fileCountRatchet } from './lib/baselineRatchet.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const flagValue = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : resolve(process.argv[i + 1]);
};

const ROOT = guardRoot(import.meta.url);
const BASELINE_FILE = flagValue(
  '--baseline',
  join(HERE, 'baselines', 'empty-state-style-baseline.json')
);
const SRC = join(ROOT, 'src');
const WRITE = process.argv.includes('--write');

const EXEMPT = ['src/shared/ui/', 'src/__tests__/'];

/** A style key named for an empty state, opening an object. */
const KEY = /^\s*(?:emptyText|emptyHint|emptyContainer|emptyTitle|emptySubtitle)\w*\s*:\s*\{/gm;

const tree = treeView(ROOT, [relative(ROOT, SRC)]);

const counts = {};
for (const file of tree.files(
  SRC,
  (rel) => /\.tsx?$/.test(rel) && !rel.split('/').includes('node_modules')
)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (EXEMPT.some((prefix) => rel.startsWith(prefix))) continue;
  const hits = (tree.text(file).match(KEY) || []).length;
  if (hits > 0) counts[rel] = hits;
}

process.exit(
  fileCountRatchet({
    counts,
    baselineFile: BASELINE_FILE,
    label: 'empty state style guard',
    header: [
      'A hand-rolled empty state style above the baseline. Render EmptyState from',
      "src/shared/ui, with variant 'inline' inside a card or under a chart's title.",
      '',
    ],
    writeCommand: 'npm run guard -- lint:empty-state-styles --write',
    write: WRITE,
  })
);
