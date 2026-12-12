#!/usr/bin/env node
// A title styled by hand with the section or card title type role looks like a heading and is
// not one: nothing gives it the header role, so the headings rotor and heading navigation skip
// it. The title components in `src/shared/ui` carry the role, `SectionTitle` for a title outside
// a card, a list group or a sheet.
//
// Not every read is a title. Some borrow the size for a figure, so this is a ratchet in the
// shape of `lint-hand-rolled-buttons.mjs` rather than a rule that refuses.
// `scripts/baselines/heading-token-baseline.json` holds the reads each file still carries. A file above
// its baseline fails, a file the baseline never listed fails, and a file the tree has already
// beaten fails with the flag to paste back.
//
// Counted: `typography.sectionTitle` and `typography.cardTitle`, spread or read by property.
//
// Not counted: `src/shared/ui/`, where the title components are built, and tests.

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
  join(HERE, 'baselines', 'heading-token-baseline.json')
);
const SRC = join(ROOT, 'src');
const WRITE = process.argv.includes('--write');

const EXEMPT = ['src/shared/ui/', 'src/__tests__/'];

const READ = /\btypography\.(?:sectionTitle|cardTitle)\b/g;

const tree = treeView(ROOT, [relative(ROOT, SRC)]);

const counts = {};
for (const file of tree.files(
  SRC,
  (rel) => /\.tsx?$/.test(rel) && !rel.split('/').includes('node_modules')
)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (EXEMPT.some((prefix) => rel.startsWith(prefix))) continue;
  const hits = (tree.text(file).match(READ) || []).length;
  if (hits > 0) counts[rel] = hits;
}

process.exit(
  fileCountRatchet({
    counts,
    baselineFile: BASELINE_FILE,
    label: 'heading token guard',
    header: [
      'A title role read outside the shared title components, which carry the header',
      'role. Use SectionTitle or the card title from src/shared/ui.',
      '',
    ],
    writeCommand: 'npm run guard -- lint:heading-tokens --write',
    write: WRITE,
  })
);
