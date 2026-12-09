#!/usr/bin/env node
// The test outcome of the Rust Coverage measure, read from its nextest run.
//
// The measure runs with the vault feature, because the floors count the lines
// the vault tests reach, and `--ignore-run-fail` writes the coverage report
// over failing tests. This script decides what the failing tests mean.
//
// A test the per-push build does not run is a vault test: it is ignored there
// or absent from it. Its failure is read red by the Vault workflow on main, not
// here, so it does not fail the nightly. Any other failing test does.
//
// Inputs:
//   --junit  the JUnit file nextest writes for the coverage profile
//   --list   `cargo nextest list --message-format json` for the per-push build

import { readFileSync } from 'node:fs';

const flagValue = (name) => {
  const i = process.argv.indexOf(name);
  if (i === -1 || i + 1 >= process.argv.length) {
    console.error(`check-rust-coverage-tests: ${name} needs a path`);
    process.exit(2);
  }
  return process.argv[i + 1];
};

const JUNIT = flagValue('--junit');
const LIST = flagValue('--list');

const testKey = (binary, name) => `${binary} ${name}`;

function readOrExit(path, what) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    console.error(
      `check-rust-coverage-tests: cannot read the ${what} at ${path} (${error.code ?? error.message})`
    );
    process.exit(1);
  }
}

// The keys of the tests the per-push build runs: every listed test that is not
// ignored there.
function perPushTests(listJson) {
  const list = JSON.parse(listJson);
  const keys = new Set();
  for (const [binary, suite] of Object.entries(list['rust-suites'] ?? {})) {
    for (const [name, testcase] of Object.entries(suite.testcases ?? {})) {
      if (!testcase.ignored) keys.add(testKey(binary, name));
    }
  }
  return keys;
}

// Each testcase in a JUnit file with whether it failed. Attributes come from
// the open tag; a failure or an error child marks the case as failed.
const CASE = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
const ATTR = /(\w+)="([^"]*)"/g;

function junitCases(xml) {
  const cases = [];
  for (const [, attrs, body = ''] of xml.matchAll(CASE)) {
    const fields = Object.fromEntries([...attrs.matchAll(ATTR)].map(([, k, v]) => [k, v]));
    cases.push({
      key: testKey(fields.classname ?? '', fields.name ?? ''),
      failed: /<(failure|error)\b/.test(body),
    });
  }
  return cases;
}

const xml = readOrExit(JUNIT, 'JUnit report');
const listJson = readOrExit(LIST, 'test list');

let cases;
let core;
try {
  cases = junitCases(xml);
  core = perPushTests(listJson);
} catch (error) {
  console.error(
    `check-rust-coverage-tests: cannot parse the report or the list (${error.message})`
  );
  process.exit(1);
}

// A report that names none of the per-push tests was read against the wrong
// list, or came from a run with no tests; either way its failures cannot be
// classified.
if (!cases.some((c) => core.has(c.key))) {
  console.error('check-rust-coverage-tests: no test in the report is one the per-push build runs');
  process.exit(1);
}

const coreFailures = cases.filter((c) => c.failed && core.has(c.key));
const vaultFailures = cases.filter((c) => c.failed && !core.has(c.key));

if (vaultFailures.length > 0) {
  console.log(
    `check-rust-coverage-tests: ${vaultFailures.length} vault test(s) failed, read red in the Vault workflow on main:`
  );
  for (const c of vaultFailures) console.log(`  ${c.key}`);
}

if (coreFailures.length > 0) {
  console.error('Rust coverage tests failed:');
  for (const c of coreFailures) console.error(`  ${c.key}`);
  console.error('');
  console.error(
    'Fix: the per-push build runs these tests too, so the Rust Tests job reads the same failure.'
  );
  process.exit(1);
}

console.log('check-rust-coverage-tests: OK');
