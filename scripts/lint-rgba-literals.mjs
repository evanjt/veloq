#!/usr/bin/env node
// Colour lives in `src/theme`. The eslint rule already refuses a raw hex, and
// the same violation turns up wearing `rgba(`: a tint, a scrim or a hairline
// written inline, invisible to a theme change and wrong in one of the two
// themes.
//
// It is a ratchet, the shape `lint-feature-imports.mjs` uses, and it has
// reached zero: `scripts/baselines/rgba-baseline.json` is empty, so any literal fails.
// The baseline holds the count each file still carries. A file
// above its baseline fails, a file the baseline never listed fails, and a file
// the tree has already beaten fails with the number to paste back, so ground a
// sweep takes cannot be given away again.
//
// The form to use instead is `colorWithOpacity(token, alpha)`, which is what
// the theme exports for exactly this and what the tree already uses in places.
//
// Not counted: `src/theme` itself, where the tokens are defined; tests; and
// `src/features/maps/styles`, which holds the hillshade's own relief tints.
//
// The test is whether a token exists for the colour, not whether the value ends
// up in a page string: a builder that already interpolates `jsLiteral(token)`
// has access to the theme and is not exempt.

import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { treeSources } from './lib/indexedSources.mjs';
import { fileCountRatchet } from './lib/baselineRatchet.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const flagValue = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : resolve(process.argv[i + 1]);
};

const ROOT = guardRoot(import.meta.url);
const BASELINE_FILE = flagValue('--baseline', join(HERE, 'baselines', 'rgba-baseline.json'));
const SRC = join(ROOT, 'src');
const WRITE = process.argv.includes('--write');

const EXEMPT = ['src/theme/', 'src/__tests__/', 'src/features/maps/styles/'];
// A quoted rgb() or rgba() opener. Template literals count: an interpolated
// channel is still a colour nobody named.
const LITERAL = /['"`]rgba?\(/g;

const counts = {};
for (const [rel, bytes] of treeSources(ROOT, [relative(ROOT, SRC) || '.'])) {
  if (!/\.tsx?$/.test(rel)) continue;
  if (EXEMPT.some((prefix) => rel.startsWith(prefix))) continue;
  const hits = (bytes.toString('utf8').match(LITERAL) || []).length;
  if (hits > 0) counts[rel] = hits;
}

process.exit(
  fileCountRatchet({
    counts,
    baselineFile: BASELINE_FILE,
    label: 'rgba guard',
    header: [
      'Raw rgba colour above the baseline. Use colorWithOpacity(token, alpha)',
      'from src/theme, or add a token there.',
      '',
    ],
    writeCommand: 'npm run guard -- lint:rgba --write',
    write: WRITE,
  })
);
