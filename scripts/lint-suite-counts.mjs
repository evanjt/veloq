#!/usr/bin/env node
// Two suite sizes held against `config/suite-ceilings.json`, so a suite that was cut does not
// grow back unseen. The daily run on main calls this as its `counts` lane.
//
//   taggedFlows    Maestro flows under `.maestro` that carry the `core` tag or a `tier` tag
//   rustTempDirs   `TempDir::new(` and `tempdir()` sites under the veloqrs crate's src and tests,
//                  each a test that opens its engine on a disk file; a test that needs no file
//                  opens `PersistentEngine::in_memory()` instead
//
// Each ceiling is today's value. A count over its ceiling fails naming both, and a count under it
// prints the number to lower the ceiling to, in the change that cut it.
//
// The core Jest file count is printed and not held, since the lane is held to a time budget
// (`lib/jestBudget.mjs`). The guard and core Rust test counts are not held either: the lane table prints their cost as time, and
// no wall time is judged.
//
// Usage: node scripts/lint-suite-counts.mjs [--root DIR] [--jest-files FILE]
// `--jest-files` names a file of one test path per
// line to count in place of running Jest, the way `--root` points the lints at a fixture.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { loadAll } from 'js-yaml';

import { gitFreeEnv, treeSources } from './lib/indexedSources.mjs';
import { holdCeilings } from './lib/suiteCeilings.mjs';

const argv = process.argv.slice(2);
const flag = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const root = resolve(flag('--root') ?? new URL('..', import.meta.url).pathname);

/** Whether a Maestro flow's header carries the `core` tag or a tier tag. */
export function isTaggedFlow(text) {
  let docs;
  try {
    docs = loadAll(text);
  } catch {
    return false;
  }
  const tags = docs.length > 1 ? docs[0]?.tags : null;
  return Array.isArray(tags) && tags.some((t) => t === 'core' || /^tier\d+$/.test(t));
}

const TEMP_DIR_SITE = /\bTempDir::new\(|\btempdir\(\)/g;
const VELOQRS_CRATE = 'modules/veloqrs/rust/veloqrs/';

/** How many on-disk temporary directory sites a Rust source holds. */
export function countTempDirSites(text) {
  return (text.match(TEMP_DIR_SITE) ?? []).length;
}

function jestFileCount() {
  const file = flag('--jest-files');
  const out = file
    ? readFileSync(resolve(file), 'utf8')
    : execFileSync(
        'npx',
        [
          'jest',
          '--config',
          'config/jest.config.js',
          '--selectProjects',
          'app',
          'dom',
          '--listTests',
        ],
        { cwd: root, encoding: 'utf8', env: gitFreeEnv(), maxBuffer: 1 << 26 }
      );
  return out.split('\n').filter((l) => l.trim() !== '').length;
}

const sources = treeSources(root, ['.maestro']);
let flows = 0;
for (const [path, bytes] of sources) {
  if (path.startsWith('.maestro/') && /\.ya?ml$/.test(path)) {
    if (isTaggedFlow(bytes.toString('utf8'))) flows += 1;
  }
}

let tempDirs = 0;
for (const [path, bytes] of treeSources(root, [`${VELOQRS_CRATE}src`, `${VELOQRS_CRATE}tests`])) {
  if (path.endsWith('.rs')) tempDirs += countTempDirSites(bytes.toString('utf8'));
}

const counts = {
  rustTempDirs: tempDirs,
  taggedFlows: flows,
};

console.log(`coreJestFiles: ${jestFileCount()}`);

const failures = holdCeilings(root, counts);
if (failures.length > 0) {
  console.error(failures.join('\n'));
  console.error(
    'A change that adds to one of these cuts another first. Raise no ceiling without the owner.'
  );
  process.exit(1);
}
