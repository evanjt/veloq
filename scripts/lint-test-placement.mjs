#!/usr/bin/env node
// Where a test goes, judged over the whole tracked tree.
//
// A test goes in the one file of the unit it calls, named for that unit. A fixed bug's case is
// a named test in that file. Nothing reads another file's text, except a cross-language contract
// in `src/__tests__/contracts/`. The suite reached 2,900 files by ignoring this: one file per
// fixed bug, a second file beside a unit's own, and tests that matched the text of a source file.
//
// Four counts are held in `config/suite-ceilings.json`, each set to today's value. A count over
// its ceiling is refused, and a change that removes files lowers its ceiling in the same change:
//   appJestFiles      every Jest file under a `__tests__` directory
//   bugsFiles         files under `src/__tests__/bugs/`
//   secondHomeFiles   files that are a second home for a unit
//   sourceReadingFiles  app-side files that read a source file's text
//
// A second home is a test file whose stem is, or starts with, the stem of a unit it imports, when
// another file with that exact stem already tests the unit. A file that calls `resetModules` or
// `isolateModules`, or opens with a `// Mock split: <module and how it differs>` line, is a
// justified mock split, and upgrade, migration, cutover and checksum tests
// are exempt from every count.
//
// Usage: node scripts/lint-test-placement.mjs [--root DIR]

import { createRequire } from 'node:module';
import { join } from 'node:path';

import { refuseEmptyListing, trackedText, treeSources } from './lib/indexedSources.mjs';

const args = process.argv.slice(2);
const rootAt = args.indexOf('--root');
const root = rootAt === -1 ? process.cwd() : args[rootAt + 1];

const CEILINGS = 'config/suite-ceilings.json';
const TEST_FILE = /(^|\/)__tests__\/.*\.test\.tsx?$/;
const EXEMPT_NAME = /upgrade|migration|cutover|checksum/i;
const MOCK_SPLIT = /\b(resetModules|isolateModules)\b|^\/\/ Mock split: \S/m;
const READS_FILES = /\b(?:readFileSync|readFile|readFileAsync|readSource|readText)\s*\(/;
const NAMES_SOURCE = /\.(?:tsx?|rs|swift|kt)['"`]/;

const RULE = [
  'The rule: a test goes in the one file of the unit it calls, named for that unit.',
  "A fixed bug's case is a named test in that file. Nothing reads another file's text,",
  'except a cross-language contract in src/__tests__/contracts/.',
].join('\n');

/** The file name without its `.test.ts(x)` and the `.vault` or `.dom` that selects its project. */
export function stemOf(path) {
  return path
    .split('/')
    .pop()
    .replace(/\.test\.tsx?$/, '')
    .replace(/\.(vault|dom)$/, '');
}

/** The module basenames a test imports, from `@/` and relative specifiers. */
function importedUnits(text) {
  const units = new Set();
  for (const m of text.matchAll(
    /(?:from|require\(|import\()\s*['"]((?:@\/|\.{1,2}\/)[^'"]+)['"]/g
  )) {
    const base = m[1]
      .split('/')
      .pop()
      .replace(/\.(tsx?|js)$/, '');
    if (base.length >= 4 && base !== 'index') units.add(base);
  }
  return units;
}

function toolingSuites() {
  try {
    const { toolingDirectories, toolingSuites: suites } = createRequire(import.meta.url)(
      join(root, 'config/jest.tooling.js')
    );
    return (path) =>
      toolingDirectories.some((dir) => path.startsWith(dir)) || suites.includes(path);
  } catch {
    return (path) => path.includes('/__tests__/scripts/');
  }
}

const sources = treeSources(root, ['src', 'config', 'modules', 'web', 'scripts']);
refuseEmptyListing(sources, 'lint:test-placement');
const isTooling = toolingSuites();

const files = [...sources.keys()]
  .filter((p) => TEST_FILE.test(p) && !p.includes('/__tests__/e2e/'))
  .sort();
const text = (p) => sources.get(p).toString('utf8');

const counts = {
  appJestFiles: files.length,
  bugsFiles: 0,
  secondHomeFiles: 0,
  sourceReadingFiles: 0,
};
const detail = { bugsFiles: [], secondHomeFiles: [], sourceReadingFiles: [] };

const homes = new Map();
for (const p of files) {
  const stem = stemOf(p).toLowerCase();
  if (!homes.has(stem)) homes.set(stem, p);
}

for (const p of files) {
  if (EXEMPT_NAME.test(p)) continue;
  const body = text(p);

  if (p.startsWith('src/__tests__/bugs/')) {
    counts.bugsFiles += 1;
    detail.bugsFiles.push(`${p} is a per-bug file. Put the case in the file of the unit it calls.`);
  }

  const readsSource = READS_FILES.test(body) && NAMES_SOURCE.test(body);
  if (readsSource && !p.startsWith('src/__tests__/contracts/') && !isTooling(p)) {
    counts.sourceReadingFiles += 1;
    detail.sourceReadingFiles.push(
      `${p} reads a source file's text. Call the unit, or move a cross-language contract to src/__tests__/contracts/.`
    );
  }

  if (MOCK_SPLIT.test(body)) continue;
  const stem = stemOf(p).toLowerCase();
  const first = homes.get(stem);
  let home;
  if (first !== undefined && first !== p) {
    home = first;
  } else {
    for (const unit of importedUnits(body)) {
      const unitStem = unit.toLowerCase();
      const candidate = homes.get(unitStem);
      if (candidate && candidate !== p && stem.startsWith(unitStem) && stem !== unitStem) {
        home = candidate;
        break;
      }
    }
  }
  if (home) {
    counts.secondHomeFiles += 1;
    detail.secondHomeFiles.push(`${p} is a second file for a unit. Put its cases in ${home}.`);
  }
}

let ceilings;
try {
  ceilings = JSON.parse(trackedText(root, CEILINGS) ?? '');
} catch {
  console.error(`${CEILINGS} is missing or is not JSON, so the test counts have no ceiling.`);
  process.exit(1);
}

const failures = [];
for (const [key, count] of Object.entries(counts)) {
  const ceiling = ceilings[key];
  if (!Number.isInteger(ceiling)) {
    failures.push(`${CEILINGS} has no integer for ${key}.`);
  } else if (count > ceiling) {
    failures.push(`${key} is ${count}, over its ceiling of ${ceiling}.`);
    failures.push(...(detail[key] ?? []).map((line) => `  ${line}`));
  } else if (count < ceiling) {
    console.log(
      `${key} is ${count}, under its ceiling of ${ceiling}. Lower the ceiling to ${count}.`
    );
  }
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  console.error('');
  console.error(RULE);
  process.exit(1);
}
