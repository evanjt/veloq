#!/usr/bin/env node
// A text style that reads one property of a role and sets the rest by hand
// keeps that property and drops the rest of the role: its size, line height,
// weight, tracking, family and tabular figures. Two texts meant to match then
// draw at two line heights, and a figure loses its fixed digit width. A type
// style is spread whole, `...typography.captionBold`, and overrides only what
// it must.
//
// The plucks still in the tree are a ratchet in the shape of
// `lint-heading-tokens.mjs` rather than a rule that refuses.
// `scripts/baselines/font-size-pluck-baseline.json` holds the plucks each file still
// carries. A file above its baseline fails, a file the baseline never listed
// fails, and a file the tree has already beaten fails with the flag to paste
// back.
//
// Counted: `fontSize`, `lineHeight` or `fontWeight` set to `typography.<role>.<same key>`.
//
// Not counted: `src/theme/`, which defines the roles, and tests.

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
  join(HERE, 'baselines', 'font-size-pluck-baseline.json')
);
const SRC = join(ROOT, 'src');
const WRITE = process.argv.includes('--write');

const EXEMPT = ['src/theme/', 'src/__tests__/'];

const PLUCK = /\b(fontSize|lineHeight|fontWeight):\s*typography\.\w+\.\1\b/g;

const tree = treeView(ROOT, [relative(ROOT, SRC)]);

const counts = {};
for (const file of tree.files(
  SRC,
  (rel) =>
    /\.tsx?$/.test(rel) && !/\.test\.tsx?$/.test(rel) && !rel.split('/').includes('node_modules')
)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (EXEMPT.some((prefix) => rel.startsWith(prefix))) continue;
  const hits = (tree.text(file).match(PLUCK) || []).length;
  if (hits > 0) counts[rel] = hits;
}

process.exit(
  fileCountRatchet({
    counts,
    baselineFile: BASELINE_FILE,
    label: 'font size pluck guard',
    header: [
      "A role's size, line height or weight read alone, which drops the rest of the",
      'role: tracking and figures too. Spread the whole role from src/theme,',
      '`...typography.<role>`.',
      '',
    ],
    writeCommand: 'npm run guard -- lint:font-size-pluck --write',
    write: WRITE,
  })
);
