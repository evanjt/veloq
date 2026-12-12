#!/usr/bin/env node
// A settings screen's cards sit inset from the screen edge and 16 dp apart, and `SettingsCard`
// is the one wrapper that does both. A bare `<Card` in a settings component carries no screen
// margin, so it runs edge to edge and touches the card beside it.
//
// So this refuses a `<Card` in `src/features/settings/components/` outside `SettingsCard.tsx`
// and `whatsNew/`. It is a ratchet: `scripts/baselines/settings-card-baseline.json` holds the count each
// file still carries, a file above it or unlisted fails, and a file below it fails with the
// number to paste back, so the list only falls.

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
  join(HERE, 'baselines', 'settings-card-baseline.json')
);
const DIR = join(ROOT, 'src/features/settings/components');
const WRITE = process.argv.includes('--write');

const EXEMPT = [
  'src/features/settings/components/SettingsCard.tsx',
  'src/features/settings/components/whatsNew/',
];

/** An opening `<Card` tag, not `<CardHeader` or another longer name. */
const BARE_CARD = /<Card(?=[\s/>])/g;

const tree = treeView(ROOT, [relative(ROOT, DIR)]);

const counts = {};
for (const file of tree.files(DIR, (rel) => /\.tsx$/.test(rel))) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (EXEMPT.some((prefix) => rel.startsWith(prefix))) continue;
  const hits = (tree.text(file).match(BARE_CARD) || []).length;
  if (hits > 0) counts[rel] = hits;
}

process.exit(
  fileCountRatchet({
    counts,
    baselineFile: BASELINE_FILE,
    label: 'settings card guard',
    header: [
      'A bare Card in a settings component runs edge to edge and touches the next card.',
      'Render SettingsCard, which insets it from the screen and spaces it from its neighbours.',
      '',
    ],
    writeCommand: 'npm run guard -- lint:settings-cards --write',
    write: WRITE,
  })
);
