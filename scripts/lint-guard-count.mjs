#!/usr/bin/env node
// The landing set's guard count, held at its ceiling as `guards` in `config/suite-ceilings.json`.
//
// A landing runs every guard in the landing set on each merge, so a set that grows without a
// check makes every landing slower. A change that adds a guard retires or merges one, or raises
// `guards` in the same change. A count under the ceiling is printed, and the change that removed
// the guard lowers the ceiling to match.
//
// Usage: node scripts/lint-guard-count.mjs [--root DIR] [--guards FILE]
// `--guards` swaps the runner's list for a test's own, as it does for the runner.

import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { gitFreeEnv, trackedText } from './lib/indexedSources.mjs';

const args = process.argv.slice(2);
const rootAt = args.indexOf('--root');
const root = rootAt === -1 ? process.cwd() : args[rootAt + 1];
const guardsAt = args.indexOf('--guards');

const CEILINGS = 'config/suite-ceilings.json';
const RUNNER = join(dirname(fileURLToPath(import.meta.url)), 'run-guards.mjs');

const runnerArgs = [RUNNER, '--set', 'landing', '--json'];
if (guardsAt !== -1) runnerArgs.push('--guards', args[guardsAt + 1]);
const count = JSON.parse(
  execFileSync('node', runnerArgs, { encoding: 'utf8', env: gitFreeEnv() })
).length;

let ceilings;
try {
  ceilings = JSON.parse(trackedText(root, CEILINGS) ?? '');
} catch {
  console.error(`${CEILINGS} is missing or is not JSON, so the guard count has no ceiling.`);
  process.exit(1);
}

const ceiling = ceilings.guards;
if (!Number.isInteger(ceiling)) {
  console.error(`${CEILINGS} has no integer for guards.`);
  process.exit(1);
}

if (count > ceiling) {
  console.error(
    [
      `landing guards is ${count}, over its ceiling of ${ceiling}.`,
      'Retire or merge a guard, or raise `guards` in config/suite-ceilings.json in the same change.',
    ].join('\n')
  );
  process.exit(1);
}
if (count < ceiling) {
  console.log(
    `landing guards is ${count}, under its ceiling of ${ceiling}. Lower the ceiling to ${count}.`
  );
}
