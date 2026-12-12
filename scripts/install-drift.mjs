#!/usr/bin/env node
// Prints the first package whose version in an install's record differs from the
// version its lockfile pins, as `<path> installed <version>, lockfile <version>`,
// and exits 1. Exits 0 with nothing printed when every recorded version is the
// one the lockfile pins.
//
//   node scripts/install-drift.mjs <package-lock.json> <node_modules/.package-lock.json>
//
// npm writes the record into an install it made. A record that disagrees with the
// lockfile means the install serves packages the lockfile does not pin. Both
// provisioning scripts read this, so a job tree and a landing tree cannot disagree
// about whether an install has drifted.
import { readFileSync } from 'node:fs';

const [lockfile, record] = process.argv.slice(2);
if (!lockfile || !record) {
  console.error(
    'usage: node scripts/install-drift.mjs <package-lock.json> <node_modules/.package-lock.json>'
  );
  process.exit(2);
}

const pinned = JSON.parse(readFileSync(lockfile, 'utf8')).packages || {};
const installed = JSON.parse(readFileSync(record, 'utf8')).packages || {};

for (const [path, entry] of Object.entries(installed)) {
  if (!entry.version) continue;
  const locked = (pinned[path] || {}).version;
  if (locked !== entry.version) {
    console.log(`${path} installed ${entry.version}, lockfile ${locked || 'has none'}`);
    process.exit(1);
  }
}
