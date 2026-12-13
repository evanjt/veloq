#!/usr/bin/env node
// Four suite sizes held against `config/suite-ceilings.json`, so a suite that was cut does not
// grow back unseen. The daily run on main calls this as its `counts` lane.
//
//   guards         guards `scripts/run-guards.mjs --set all --list` names
//   coreRustTests  `#[test]` functions of veloqrs that run without the `vault` feature
//   taggedFlows    Maestro flows under `.maestro` that carry the `core` tag or a `tier` tag
//   coreJestFiles  files `jest --selectProjects app dom --listTests` lists
//
// Each ceiling is today's value. A count over its ceiling fails naming both, and a count under it
// prints the number to lower the ceiling to, in the change that cut it.
//
// Usage: node scripts/lint-suite-counts.mjs [--root DIR] [--guards FILE.json] [--jest-files FILE]
// `--guards` is passed to the guard runner, and `--jest-files` names a file of one test path per
// line to count in place of running Jest, the way `--root` points the lints at a fixture.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { loadAll } from 'js-yaml';

import { gitFreeEnv, treeSources, trackedText } from './lib/indexedSources.mjs';

const argv = process.argv.slice(2);
const flag = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const root = resolve(flag('--root') ?? new URL('..', import.meta.url).pathname);
const CEILINGS = 'config/suite-ceilings.json';
const RUST_CRATE = 'modules/veloqrs/rust/veloqrs/';

/** `#[test]` functions in one Rust file, less those a following `vault` attribute ignores. */
export function coreRustTests(text) {
  const lines = text.split('\n');
  let count = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^\s*#\[(?:tokio::)?test\b/.test(lines[i])) continue;
    let vault = false;
    for (let j = i - 1; j <= i + 4 && j < lines.length; j += 1) {
      if (j >= 0 && /cfg_attr\(not\(feature = "vault"\), ignore/.test(lines[j])) vault = true;
      if (j > i && !lines[j].trim().startsWith('#[')) break;
    }
    if (!vault) count += 1;
  }
  return count;
}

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

function guardCount() {
  const args = ['scripts/run-guards.mjs', '--set', 'all', '--list'];
  const file = flag('--guards');
  if (file) args.push('--guards', resolve(file));
  const out = execFileSync('node', args, {
    cwd: new URL('..', import.meta.url).pathname,
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  return out.split('\n').filter((l) => l.trim() !== '').length;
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

const sources = treeSources(root, ['.maestro', 'modules/veloqrs/rust/veloqrs']);
let rustTests = 0;
let flows = 0;
for (const [path, bytes] of sources) {
  if (path.startsWith(RUST_CRATE) && path.endsWith('.rs')) {
    rustTests += coreRustTests(bytes.toString('utf8'));
  } else if (path.startsWith('.maestro/') && /\.ya?ml$/.test(path)) {
    if (isTaggedFlow(bytes.toString('utf8'))) flows += 1;
  }
}

const counts = {
  guards: guardCount(),
  coreRustTests: rustTests,
  taggedFlows: flows,
  coreJestFiles: jestFileCount(),
};

let ceilings;
try {
  ceilings = JSON.parse(trackedText(root, CEILINGS) ?? '');
} catch {
  console.error(`${CEILINGS} is missing or is not JSON, so the suite counts have no ceiling.`);
  process.exit(1);
}

const failures = [];
for (const [key, count] of Object.entries(counts)) {
  const ceiling = ceilings[key];
  if (!Number.isInteger(ceiling)) {
    failures.push(`${CEILINGS} has no integer for ${key}.`);
  } else if (count > ceiling) {
    failures.push(`${key} is ${count}, over its ceiling of ${ceiling}.`);
  } else if (count < ceiling) {
    console.log(
      `${key} is ${count}, under its ceiling of ${ceiling}. Lower the ceiling to ${count}.`
    );
  }
}
if (failures.length > 0) {
  console.error(failures.join('\n'));
  console.error(
    'A change that adds to one of these cuts another first. Raise no ceiling without the owner.'
  );
  process.exit(1);
}
