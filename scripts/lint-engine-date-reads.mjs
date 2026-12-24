#!/usr/bin/env node
// An engine date is read through `src/shared/time/startDate.ts` or `src/shared/format/format.ts`.
//
// The engine stores the athlete's wall clock stamped as UTC. `new Date(seconds * 1000)` read in
// local time shows the neighbouring day wherever the device is not on UTC, and a zoneless
// `start_date_local` parsed with `new Date` and turned into epoch seconds stamps the device's
// zone instead of the athlete's clock. The two owner files hold the reads that are right.
//
// `date.getTime() / 1000` is the same read in the other direction: a window bound built that way is a true instant
// against a wall-clock column, so it goes through `localWallClockToEpochSeconds` or `Date.UTC`.
//
// A moment that really is an instant (a recorded run time, a request-budget reset) says so with
// `// true-instant: <reason>` on the same line, and the reason cannot be blank.
//
// Sites that open work still owns are recorded by file and count in
// `engine-date-reads-baseline.json`. A file above its count fails, and a file below it fails
// too, so the list only shrinks.

import { dirname, join, relative, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lowerFlatBaseline, settleRatchet } from './lib/baselineRatchet.mjs';
import { refuseEmptyListing, treeSources } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const flag = (name) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};
const ROOT = guardRoot(import.meta.url);
const BASELINE_FILE = resolve(
  flag('--baseline') ?? join(HERE, 'baselines', 'engine-date-reads-baseline.json')
);

// Connect cannot import the app's modules, so its own `web/connect/format.ts` writes every
// Connect day, through formatters pinned to UTC.
const OWNERS = new Set([
  'src/shared/time/startDate.ts',
  'src/shared/format/format.ts',
  'web/connect/format.ts',
]);
const CALL_ARGS = String.raw`(?:[^()]|\((?:[^()]|\([^()]*\))*\))*`;
const SECONDS_READ = new RegExp(String.raw`new Date\(${CALL_ARGS}\*\s*1000\s*\)`);
const WALL_CLOCK_PARSE = new RegExp(
  String.raw`new Date\(${CALL_ARGS}start_date_local${CALL_ARGS}\)\.getTime\(\)\s*\/\s*1000`
);
const INSTANT_SECONDS = /\.getTime\(\)\s*\/\s*1000/;
const MARKER = /\/\/\s*true-instant:\s*(\S.*)?$/;

const sources = treeSources(ROOT, ['src', 'web']);
refuseEmptyListing(sources, 'engine date read guard');

const counts = new Map();
const sites = new Map();
const blank = [];

for (const [rel, bytes] of sources) {
  if (!/\.(ts|tsx)$/.test(rel) || OWNERS.has(rel) || rel.startsWith('src/__tests__/')) continue;
  const lines = bytes.toString('utf8').split('\n');
  lines.forEach((text, i) => {
    if (!SECONDS_READ.test(text) && !WALL_CLOCK_PARSE.test(text) && !INSTANT_SECONDS.test(text))
      return;
    const marker = MARKER.exec(text);
    if (marker?.[1]) return;
    if (marker) {
      blank.push(`${rel}:${i + 1}`);
      return;
    }
    counts.set(rel, (counts.get(rel) ?? 0) + 1);
    sites.set(rel, [...(sites.get(rel) ?? []), `${rel}:${i + 1}  ${text.trim()}`]);
  });
}

let baseline = {};
try {
  baseline = JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));
} catch {
  baseline = {};
}

if (process.argv.includes('--lower')) {
  process.exit(
    lowerFlatBaseline({
      baselineFile: BASELINE_FILE,
      counts: Object.fromEntries(counts),
      label: 'engine-date-reads',
    })
  );
}

const problems = blank.map((at) => `${at}: a true-instant marker needs a reason`);
const beaten = [];
for (const [rel, n] of counts) {
  const allowed = baseline[rel] ?? 0;
  if (n > allowed) {
    problems.push(
      `${rel}: ${n} raw engine date reads, ${allowed} recorded\n      ${sites.get(rel).join('\n      ')}`
    );
  }
}
for (const [rel, allowed] of Object.entries(baseline)) {
  const n = counts.get(rel) ?? 0;
  if (n < allowed) {
    beaten.push([rel, allowed, n]);
  }
}

if (problems.length > 0) {
  console.error(
    'Engine dates: an engine wall-clock date is read through startDate.ts or format.ts.\n'
  );
  for (const p of problems) console.error(`  ${p}`);
  console.error(
    '\nUse formatEpochDayUtc, epochDayKeyUtc or wallClockSecondsToLocalDate. A true instant'
  );
  console.error('carries `// true-instant: <reason>` on the line.');
}
const code = settleRatchet({
  over: problems,
  under: beaten,
  line: ([rel, allowed, n]) => `  ${rel}: baseline records ${allowed} reads and ${n} remain`,
  writeCommand: `lower the entries in ${relative(ROOT, BASELINE_FILE)}`,
});
if (code !== 0) process.exit(code);
console.log(
  `engine dates: ${[...counts.values()].reduce((a, b) => a + b, 0)} baseline reads, none new.`
);
