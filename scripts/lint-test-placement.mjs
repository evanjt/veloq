#!/usr/bin/env node
// Where a test goes, judged over the whole tracked tree.
//
// A test goes in the one file of the unit it calls, named for that unit. A fixed bug's case is
// a named test in that file. Nothing reads another file's text, except a cross-language contract
// in `src/__tests__/contracts/`. The suite reached 2,900 files by ignoring this: one file per
// fixed bug, a second file beside a unit's own, and tests that matched the text of a source file.
//
// A suite whose unit is under `src/` sits at `src/__tests__/<the unit's directory under src>/
// <unit>.test.ts(x)`, so `src/features/routes/hooks/useX.ts` is tested at
// `src/__tests__/features/routes/hooks/useX.test.ts`. A suite whose unit is under `web/`,
// `scripts/`, `plugins/` or `modules/` stays in the `src/__tests__` directory named for that root.
// A suite that drives several features sits in `src/__tests__/integration/`.
//
// Six counts are held in `config/suite-ceilings.json`, each set to today's value. A count over
// its ceiling is refused, and a change that removes files lowers its ceiling in the same change:
//   appJestFiles      every Jest file under a `__tests__` directory
//   bugsFiles         files under `src/__tests__/bugs/`
//   secondHomeFiles   files that are a second home for a unit
//   sourceReadingFiles  app-side files that read a source file's text
//   toolingSourceReadingFiles  tooling suites that read the text of a script, workflow or source
//                     file instead of running it, which `sourceReadingFiles` leaves out
//   misplacedFiles    a suite under one of the type-first directories `components`, `lib`,
//                     `hooks`, `providers`, `stores` or `services` of `src/__tests__/`, directly in
//                     `src/__tests__/features/` or `src/__tests__/features/<feature>/`, or in a
//                     `__tests__` directory under `src/` outside `src/__tests__/`
//
// A second home is a test file that another file of the same name already tests, or a test whose
// name starts with the name of a unit it imports, when the file named for that unit imports the
// same module. Names select a candidate only: a home must resolve to the module the test imports,
// so two files named alike that call different modules are two units. A `.dom` file runs in a
// different Jest project from its plain neighbour and is never a home for it. A file named for a
// unit it imports is that unit's file, so it is no second home for a unit its name extends.
// A file that calls `resetModules` or `isolateModules`, or opens with a
// `// Mock split: <module and how it differs>` line, is a justified mock split, and upgrade,
// migration, cutover and checksum tests are exempt from every count.
//
// `--homes` prints `current path -> mirrored path` for each misplaced suite whose unit resolves to
// a tracked path, and `current path unresolved` for the rest.
//
// Usage: node scripts/lint-test-placement.mjs [--root DIR] [--homes]

import { createRequire } from 'node:module';
import { join, posix } from 'node:path';

import { refuseEmptyListing, trackedText, treeSources } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const args = process.argv.slice(2);
const root = guardRoot(import.meta.url);

const showHomes = args.includes('--homes');

const CEILINGS = 'config/suite-ceilings.json';
const TEST_FILE = /(^|\/)__tests__\/.*\.test\.tsx?$/;
const EXEMPT_NAME = /upgrade|migration|cutover|checksum/i;
const MOCK_SPLIT = /\b(resetModules|isolateModules)\b|^\/\/ Mock split: \S/m;
const READS_FILES = /\b(?:readFileSync|readFile|readFileAsync|readSource|readText)\s*\(/;
const NAMES_SOURCE = /\.(?:tsx?|rs|swift|kt)['"`]/;
const NAMES_TOOLING_SOURCE = /\.(?:mjs|sh|ya?ml|[cm]?js)['"`]/;
const SCRIPT_PATH = /['"]((?:\.{1,2}\/)*scripts\/[^'"]+)['"]/g;

const TYPE_FIRST = /^src\/__tests__\/(?:components|lib|hooks|providers|stores|services)\//;
const FEATURE_ROOT = /^src\/__tests__\/features\/(?:[^/]+\/)?[^/]+$/;

/** Whether a suite sits outside the mirrored layout. */
export function isMisplaced(path) {
  if (TYPE_FIRST.test(path) || FEATURE_ROOT.test(path)) return true;
  return path.startsWith('src/') && !path.startsWith('src/__tests__/');
}

const RULE = [
  'The rule: a test goes in the one file of the unit it calls, named for that unit.',
  "A fixed bug's case is a named test in that file. Nothing reads another file's text,",
  'except a cross-language contract in src/__tests__/contracts/.',
  "A suite whose unit is under src/ sits at src/__tests__/<the unit's directory under src>/<unit>.test.ts(x).",
  'A suite that drives several features sits in src/__tests__/integration/.',
].join('\n');

/** The file name without its `.test.ts(x)` and the `.vault` or `.dom` that selects its project. */
export function stemOf(path) {
  return path
    .split('/')
    .pop()
    .replace(/\.test\.tsx?$/, '')
    .replace(/\.(vault|dom)$/, '');
}

/** The module a specifier names, as a path under the root with no extension or `/index`. */
function resolveModule(from, spec) {
  let path = spec;
  if (spec.startsWith('@/')) path = `src/${spec.slice(2)}`;
  else if (spec.startsWith('.')) path = posix.join(posix.dirname(from), spec);
  return path.replace(/\.(tsx?|jsx?|mjs)$/, '').replace(/\/index$/, '');
}

/**
 * The modules a test reaches, resolved under the root: the `@/` and relative imports, and the
 * script a tooling suite runs by path. A source file named in a string is read, not called, so
 * it names no unit here. Test helpers under `__tests__` are shared by every suite and are left out.
 */
function importedModules(from, body) {
  const specs = importedSpecifiers(body);
  for (const m of body.matchAll(SCRIPT_PATH)) specs.push(m[1]);
  return new Set(
    specs.map((spec) => resolveModule(from, spec)).filter((m) => !m.includes('/__tests__/'))
  );
}

const basenameOf = (module) => module.split('/').pop().toLowerCase();

/** The name a home is matched on: the file name without `.test.ts(x)` and `.vault`. */
function homeName(path) {
  return path
    .split('/')
    .pop()
    .replace(/\.test\.tsx?$/, '')
    .replace(/\.vault$/, '')
    .toLowerCase();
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

/** The specifiers of the `@/` and relative imports a test makes. */
function importedSpecifiers(text) {
  return [...text.matchAll(/(?:from|require\(|import\()\s*['"]((?:@\/|\.{1,2}\/)[^'"]+)['"]/g)].map(
    (m) => m[1]
  );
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
  toolingSourceReadingFiles: 0,
  misplacedFiles: 0,
};
const detail = {
  bugsFiles: [],
  secondHomeFiles: [],
  sourceReadingFiles: [],
  toolingSourceReadingFiles: [],
  misplacedFiles: [],
};

const unitFiles = new Map();
for (const q of sources.keys()) {
  if (!q.startsWith('src/') || TEST_FILE.test(q) || q.endsWith('.d.ts')) continue;
  const base = q
    .split('/')
    .pop()
    .replace(/\.(tsx?|js)$/, '');
  if (!unitFiles.has(base)) unitFiles.set(base, []);
  unitFiles.get(base).push(q);
}

/** The mirrored path of a suite whose named unit resolves to one tracked file under src/. */
function mirroredPath(path, body) {
  const name = path.split('/').pop();
  const stem = stemOf(path);
  for (const spec of importedSpecifiers(body)) {
    const base = spec
      .split('/')
      .pop()
      .replace(/\.(tsx?|js)$/, '');
    if (base.length < 4 || base === 'index') continue;
    if (
      stem.toLowerCase() !== base.toLowerCase() &&
      !stem.toLowerCase().startsWith(base.toLowerCase())
    ) {
      continue;
    }
    const candidates = unitFiles.get(base) ?? [];
    const exact = spec.startsWith('@/')
      ? candidates.filter((c) => c.replace(/\.(tsx?|js)$/, '') === `src/${spec.slice(2)}`)
      : [];
    const pick = exact.length === 1 ? exact : candidates;
    if (pick.length !== 1) continue;
    const dir = pick[0].split('/').slice(1, -1).join('/');
    const mirroredName = stem === base ? name : `${base}${name.slice(stem.length)}`;
    return `src/__tests__/${dir}/${mirroredName}`;
  }
  return undefined;
}

const byName = new Map();
for (const p of files) {
  const name = homeName(p);
  if (!byName.has(name)) byName.set(name, []);
  byName.get(name).push(p);
}
const modulesOf = new Map(files.map((p) => [p, importedModules(p, text(p))]));
const sharesModule = (a, b) => [...modulesOf.get(a)].some((m) => modulesOf.get(b).has(m));
// A file with no in-tree import has no module to compare, so the name alone decides.
const sameUnit = (a, b) =>
  modulesOf.get(a).size === 0 || modulesOf.get(b).size === 0 || sharesModule(a, b);

const homeLines = [];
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

  if (
    isTooling(p) &&
    READS_FILES.test(body) &&
    (NAMES_SOURCE.test(body) || NAMES_TOOLING_SOURCE.test(body))
  ) {
    counts.toolingSourceReadingFiles += 1;
    detail.toolingSourceReadingFiles.push(
      `${p} reads the text of a script, workflow or source file. Run the script against a fixture, or parse the workflow, and assert what it does.`
    );
  }

  if (isMisplaced(p)) {
    counts.misplacedFiles += 1;
    const mirrored = mirroredPath(p, body);
    detail.misplacedFiles.push(
      mirrored
        ? `${p} is not at its mirrored path. Move it to ${mirrored}.`
        : `${p} is not at its mirrored path. Put it at src/__tests__/<its unit's directory under src>/.`
    );
    homeLines.push(mirrored ? `${p} -> ${mirrored}` : `${p} unresolved`);
  }

  if (MOCK_SPLIT.test(body)) continue;
  const name = homeName(p);
  const isDom = name.endsWith('.dom');
  const unitName = isDom ? name.slice(0, -'.dom'.length) : name;
  const sameName = byName.get(name);
  let home = sameName.slice(0, sameName.indexOf(p)).find((q) => sameUnit(p, q));
  const ownUnit = [...modulesOf.get(p)].some((m) => basenameOf(m) === unitName);
  if (home === undefined && !ownUnit) {
    for (const module of modulesOf.get(p)) {
      const unit = basenameOf(module);
      if (unit.length < 4 || unit === 'index' || unit === unitName) continue;
      if (!unitName.startsWith(unit)) continue;
      const candidates = byName.get(isDom ? `${unit}.dom` : unit) ?? [];
      home = candidates.find((q) => q !== p && modulesOf.get(q).has(module));
      if (home !== undefined) break;
    }
  }
  if (home) {
    counts.secondHomeFiles += 1;
    detail.secondHomeFiles.push(`${p} is a second file for a unit. Put its cases in ${home}.`);
  }
}

if (showHomes) {
  console.log(homeLines.join('\n'));
  process.exit(0);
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
