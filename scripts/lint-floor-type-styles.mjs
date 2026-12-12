#!/usr/bin/env node
// The smallest type style, `micro` at 10px, is
// the floor of the scale and is for one or two words: a chip value, an axis
// tick, a zone letter. A sentence set at it is the line a reader cannot
// read at the largest text size, so a sentence takes `caption`. Licence and
// attribution text is the one sentence allowed at `micro`.
//
// Most reads left are chart ticks and chip values still being moved to the
// chart text size, so this is a ratchet in the shape of
// `lint-font-size-pluck.mjs`. `scripts/baselines/floor-type-style-baseline.json` holds
// the reads each file still carries. A file above its baseline fails, a file
// the baseline never listed fails, and a file the tree has already beaten
// fails with the flag to paste back.
//
// Counted: every `typography.micro`, spread or
// plucked.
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
  join(HERE, 'baselines', 'floor-type-style-baseline.json')
);
const SRC = join(ROOT, 'src');
const WRITE = process.argv.includes('--write');

const EXEMPT = ['src/theme/', 'src/__tests__/'];

const FLOOR_READ = /\btypography\.micro\b/g;

const tree = treeView(ROOT, [relative(ROOT, SRC)]);

const counts = {};
for (const file of tree.files(
  SRC,
  (rel) =>
    /\.tsx?$/.test(rel) && !/\.test\.tsx?$/.test(rel) && !rel.split('/').includes('node_modules')
)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (EXEMPT.some((prefix) => rel.startsWith(prefix))) continue;
  const hits = (tree.text(file).match(FLOOR_READ) || []).length;
  if (hits > 0) counts[rel] = hits;
}

process.exit(
  fileCountRatchet({
    counts,
    baselineFile: BASELINE_FILE,
    label: 'floor type style guard',
    header: [
      'A read of the 10px micro style past the baseline. They',
      'are for one or two words; a sentence takes `...typography.caption`, and',
      'licence or attribution text alone may sit at micro.',
      '',
    ],
    writeCommand: 'npm run guard -- lint:floor-type-styles --write',
    write: WRITE,
  })
);
