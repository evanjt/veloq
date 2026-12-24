#!/usr/bin/env node
// Runs Jest for the canary and the nightly lanes, and reruns each failed file once, alone. A file
// that passes alone is recorded as flaky with the load it failed under, and the run passes. A
// protected suite, or a file that fails again, keeps the run red. The gate never calls this.
//
// Usage: rerun-flaky-jest.mjs -- <jest arguments>
// VELOQ_FLAKE_RECORD: a file the flaky files are appended to, one line each: path, load.

import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';

import { rerunnable } from './lib/flakyRerun.mjs';

const split = process.argv.indexOf('--');
const jestArgs = split === -1 ? process.argv.slice(2) : process.argv.slice(split + 1);
const jest = (args) => spawnSync('npx', ['jest', ...args], { stdio: 'inherit' });

const dir = mkdtempSync(join(tmpdir(), 'rerun-flaky-'));
try {
  const given = jestArgs.find((arg) => arg.startsWith('--outputFile='));
  const out = given ? given.slice('--outputFile='.length) : join(dir, 'results.json');
  const first = jest(given ? jestArgs : [...jestArgs, '--json', `--outputFile=${out}`]);
  if (first.status === 0) process.exit(0);
  let results;
  try {
    results = JSON.parse(readFileSync(out, 'utf8'));
  } catch {
    process.exit(first.status ?? 1);
  }
  const files = rerunnable(results, process.cwd());
  if (!files) process.exit(first.status ?? 1);
  const load = loadavg()[0].toFixed(1);
  const settled = [];
  for (const file of files) {
    const again = jest([
      ...jestArgs.filter((arg) => arg !== '--json' && !arg.startsWith('--outputFile=')),
      '--runTestsByPath',
      file,
    ]);
    if (again.status !== 0) process.exit(again.status ?? 1);
    settled.push(file);
  }
  for (const file of settled) {
    console.log(`flaky: ${file} failed once under load ${load} and passed alone`);
    if (process.env.VELOQ_FLAKE_RECORD) {
      appendFileSync(process.env.VELOQ_FLAKE_RECORD, `${file}\t${load}\n`);
    }
  }
  process.exit(0);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
