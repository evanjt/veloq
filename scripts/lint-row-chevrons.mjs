#!/usr/bin/env node
// A disclosure chevron promises that pressing the row opens something else,
// and the shared `Row` in `src/shared/ui/Row.tsx` is the one place that draws
// it: a row marked `navigate` gets it and a row marked `act` does not. Rows
// built beside it drew their own chevron at 20, 22 and 24 pt, or typed a '›'
// after the label, and rows that ran an action, a destructive one among them,
// wore the same mark as rows that open a screen.
//
// Counted, per file under `src/app` and `src/features`: every `chevron-right`
// icon name and every '›' character. Both are a disclosure mark drawn by hand.
//
// Demanding zero would fail every commit, since chevrons on cards, popups and
// expand toggles have not been swept yet, so this is a ratchet in the shape of
// `lint-hand-rolled-buttons.mjs`. `scripts/baselines/row-chevron-baseline.json` holds the
// count each file still carries. A file above its baseline fails, a file the
// baseline never listed fails, and a file the tree has already beaten fails
// with the command that lowers it, so ground a sweep takes stays taken.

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
const BASELINE_FILE = flagValue('--baseline', join(HERE, 'baselines', 'row-chevron-baseline.json'));
const WRITE = process.argv.includes('--write');

const SCOPES = ['src/app', 'src/features'];

/** A chevron icon name in either quote, or a typed disclosure arrow. */
const MARK = /['"]chevron-right['"]|›/g;

const tree = treeView(ROOT, SCOPES);

const counts = {};
for (const scope of SCOPES) {
  for (const file of tree.files(
    join(ROOT, scope),
    (rel) => /\.tsx?$/.test(rel) && !rel.split('/').includes('node_modules')
  )) {
    const rel = relative(ROOT, file).split('\\').join('/');
    const hits = (tree.text(file).match(MARK) || []).length;
    if (hits > 0) counts[rel] = hits;
  }
}

process.exit(
  fileCountRatchet({
    counts,
    baselineFile: BASELINE_FILE,
    label: 'row chevron guard',
    header: [
      'A disclosure chevron or typed › drawn outside the shared Row. Use Row from',
      "src/shared/ui with behaviour 'navigate', or 'act' for a row that opens nothing.",
      '',
    ],
    writeCommand: 'npm run guard -- lint:row-chevrons --write',
    write: WRITE,
  })
);
