#!/usr/bin/env node
// A connect page writes a day through one formatter in `web/connect/format.ts`: `dayText` for a
// wall-clock second, `dayTextOf` for a `YYYY-MM-DD` string. A table cell, an axis or a palette
// row that prints an ISO day beside words in the page locale makes the reader parse two formats
// on one page. `web/connect/map/view.ts` holds `isoDay`, the key of the timeline, and
// `format.ts` is the formatter itself, so both are outside the check.
//
// Refused: `toISOString().slice(0, 10)` or `.slice(0, 10)` in `web/connect/`, unless the line
// is one of the keys in ALLOWED. Each key stays ISO for a reason that is not display: a hash or a
// wire value, a table's sort key, an axis value, a file name. An allowance whose file is in the
// tree and matches no line is refused too, so the list cannot outlive the code it describes.
//
// Usage: node scripts/lint-connect-day-format.mjs [--root DIR]

import { treeView } from './lib/indexedSources.mjs';

const args = process.argv.slice(2);
const rootAt = args.indexOf('--root');
const root = rootAt === -1 ? process.cwd() : args[rootAt + 1];

const OWNERS = new Set(['web/connect/format.ts', 'web/connect/map/view.ts']);
const ISO_DAY_SLICE = /\.slice\(0, ?10\)/;

// The start of a trimmed line that is an ISO key, and why it stays ISO.
const ALLOWED = [
  {
    file: 'web/connect/fitness.ts',
    start: 'export const dayOfWall = (seconds: number)',
    why: 'the day the fitness read sends the engine as a request parameter',
  },
  {
    file: 'web/connect/exportArchive.ts',
    start: 'return now.toISOString().slice(0, 10);',
    why: 'the stamp in an export file name',
  },
  {
    file: 'web/connect/sectionsList.ts',
    start: 'date: section.at.slice(0, 10),',
    why: 'the ISO day a retired row carries, which SectionsPage writes through dayTextOf',
  },
  {
    file: 'web/connect/dashboard.ts',
    start: 'const first = Date.parse(`${start.slice(0, 10)}T00:00:00Z`);',
    why: 'parses the start day of a span to step through its days',
  },
  {
    file: 'web/connect/dashboard.ts',
    start: 'new Date(first + n * 86_400_000).toISOString().slice(0, 10)',
    why: 'the day keys a span steps through, matched against the activities',
  },
  {
    file: 'web/connect/fitnessOverlay.ts',
    start:
      'const dayOfWall = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);',
    why: 'the oldest and newest days the last-year wellness ask sends on the wire',
  },
  {
    file: 'web/connect/dashboard.ts',
    start: '.filter((dot) => days.includes(dot.startDateLocal.slice(0, 10)))',
    why: 'matches an activity to a day key',
  },
  {
    file: 'web/connect/dashboard.ts',
    start: 'date: source.startDateLocal.slice(0, 10),',
    why: 'the ISO day of a decoupling row, which FitnessPane writes through dayTextOf',
  },
  {
    file: 'web/connect/charts/Calendar.tsx',
    start: 'new Date(Date.parse(date) + n * 86_400_000).toISOString().slice(0, 10);',
    why: 'day-key arithmetic for the heatmap cells',
  },
  {
    file: 'web/connect/pages/FitnessPane.tsx',
    start: 'x={dateAxis(sorted.map((dot) => dot.startDateLocal.slice(0, 10)))}',
    why: 'the ISO day values an axis is built from; the axis writes its own labels',
  },
];

const view = treeView(root, ['web/connect']);
const failures = [];
const used = new Set();
const present = new Set();

for (const file of view.files(`${root}/web/connect`, (rel) => /\.(tsx?|jsx?)$/.test(rel))) {
  const rel = file.slice(root.length + 1);
  present.add(rel);
  if (OWNERS.has(rel)) continue;
  const lines = (view.text(file) ?? '').split('\n');
  lines.forEach((line, index) => {
    if (!ISO_DAY_SLICE.test(line)) return;
    const text = line.trim();
    const allowance = ALLOWED.find((entry) => entry.file === rel && text.startsWith(entry.start));
    if (allowance) {
      used.add(allowance);
      return;
    }
    failures.push(
      `${rel}:${index + 1} writes an ISO day. Write it with dayText or dayTextOf from web/connect/format.ts.`
    );
  });
}

for (const entry of ALLOWED) {
  if (present.has(entry.file) && !used.has(entry)) {
    failures.push(
      `${entry.file} allows "${entry.start}" but no line matches it. Remove the allowance.`
    );
  }
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
