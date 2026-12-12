#!/usr/bin/env node
// A chart is given its plot height by its job, from the `chartHeight` family in
// `src/theme/chartConstants.ts`: spark, strip, glance, trend and detail. A chart, plot, sparkline
// or skeleton given a number of its own, or a chart height constant set to one, makes plot sizes
// follow the file they were written in.
//
// `scripts/baselines/chart-height-baseline.json` holds the sites still to move, by file, with the reason a
// file is kept. A file above its count fails, a file the baseline never listed fails, and a file
// below its count fails until the baseline is lowered. `--write` rewrites the counts and keeps the
// reasons.

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileCountRatchet } from './lib/baselineRatchet.mjs';
import { chartHeightSites } from './lib/chartHeights.mjs';
import { treeView } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const flagValue = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : resolve(process.argv[i + 1]);
};

const ROOT = guardRoot(import.meta.url);
const BASELINE_FILE = flagValue(
  '--baseline',
  join(HERE, 'baselines', 'chart-height-baseline.json')
);
const WRITE = process.argv.includes('--write');

const FAMILY_FILE = 'src/theme/chartConstants.ts';
const EXEMPT = [/(^|\/)__tests__\//, /(^|\/)__mocks__\//, /\.test\.tsx?$/];

const tree = treeView(ROOT, ['src']);
const counts = {};
const lines = {};
for (const file of tree.files(join(ROOT, 'src'), (rel) => /\.tsx?$/.test(rel))) {
  const rel = file
    .slice(ROOT.length + 1)
    .split('\\')
    .join('/');
  if (rel === FAMILY_FILE || EXEMPT.some((pattern) => pattern.test(rel))) continue;
  const found = chartHeightSites(tree.text(file), rel, {
    chartFile: /Chart[^/]*\.tsx$/.test(rel),
  });
  if (found.length > 0) {
    counts[rel] = found.length;
    lines[rel] = found;
  }
}
/** The baseline keeps a reason per file beside its counts, and `--write` keeps those reasons. */
const SITES_SHAPE = {
  read: (stored) => stored.sites ?? {},
  write: (sorted, stored) => ({
    sites: sorted,
    reasons: Object.fromEntries(
      Object.entries(stored?.reasons ?? {}).filter(([file]) => file in sorted)
    ),
  }),
};

process.exit(
  fileCountRatchet({
    counts,
    baselineFile: BASELINE_FILE,
    label: 'chart height guard',
    header: [
      'A chart, plot or sparkline given a numeric height, above the baseline.',
      'Read the height from chartHeight in src/theme (spark, strip, glance, trend,',
      'detail), the one that matches what the chart is for.',
      '',
    ],
    writeCommand: 'npm run guard -- lint:chart-heights --write',
    write: WRITE,
    shape: SITES_SHAPE,
    detail: (file) => `  (lines ${lines[file].join(', ')})`,
  })
);
