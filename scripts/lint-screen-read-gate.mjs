#!/usr/bin/env node
// Every engine screen read is in the table the read-cost gate measures.
//
// `tests/screen_read_bytes.rs` runs each read against a library of 60 and one of 180
// activities and holds its bytes, allocations and SQLite steps. A read added
// under `persistence/screens` and left out of that table is held to nothing, so
// its cost can grow with the library with no test noticing.
//
// A screen read is a public function there whose name ends in `_data`, or the
// feed's filter bounds, with the `_with`, `_under`, `_ending`, `_refilling` and
// `_with_key` forms taken as the read they serve. A read the table has not
// reached yet is named in `NOT_YET_MEASURED` below. A read in that list that the
// table now holds fails too, so the list only shrinks.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { guardRoot } from './lib/guardArgs.mjs';

const ROOT = guardRoot(import.meta.url);
const CRATE = 'modules/veloqrs/rust/veloqrs';
const SCREENS = `${CRATE}/src/persistence/screens`;
const TABLE = `${CRATE}/tests/screen_read_bytes.rs`;
// Reads the front end polls that live beside the FFI exports rather than under
// `screens`.
const EXPORT_FILES = [`${CRATE}/src/ffi.rs`];

// Reads whose lowered record the table has no field list for yet.
export const NOT_YET_MEASURED = [];

const READ_NAME = /^(?:.*_data|feed_filter_bounds)$/;
const SUFFIX = /_(?:with_key|with|under|ending|refilling)$/;

function sourcesUnder(dir) {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourcesUnder(`${dir}/${entry.name}`)
      : entry.name.endsWith('.rs')
        ? [`${dir}/${entry.name}`]
        : []
  );
}

/** The screen reads a source file exports, hidden measurement hooks left out. */
function readsIn(text) {
  const names = new Set();
  const lines = text.split('\n');
  lines.forEach((line, at) => {
    const m = /^\s*pub fn ([a-z0-9_]+)/.exec(line);
    if (!m || !READ_NAME.test(m[1])) return;
    const before = lines.slice(Math.max(0, at - 6), at).join('\n');
    if (before.includes('#[doc(hidden)]')) return;
    names.add(m[1].replace(SUFFIX, ''));
  });
  return names;
}

const table = existsSync(join(ROOT, TABLE)) ? readFileSync(join(ROOT, TABLE), 'utf8') : '';
const measured = new Set(
  [...table.matchAll(/^\s*\(\s*"([a-z0-9_]+)",\s*Shape::/gm)].map((m) => m[1])
);
const gated = (name) => measured.has(name) || [...measured].some((m) => m.startsWith(`${name}_`));

const exported = new Set();
const files = [...sourcesUnder(SCREENS), ...EXPORT_FILES.filter((f) => existsSync(join(ROOT, f)))];
for (const file of files) {
  for (const name of readsIn(readFileSync(join(ROOT, file), 'utf8'))) exported.add(name);
}

const failures = [];
for (const name of [...exported].sort()) {
  const listed = NOT_YET_MEASURED.includes(name);
  if (!gated(name) && !listed) {
    failures.push(`${name} is a screen read missing from the table in ${TABLE}`);
  }
  if (gated(name) && listed) {
    failures.push(
      `${name} is in the table now: take it off NOT_YET_MEASURED in scripts/lint-screen-read-gate.mjs`
    );
  }
}
for (const name of NOT_YET_MEASURED) {
  if (!exported.has(name))
    failures.push(`${name} is on NOT_YET_MEASURED and no longer exported: remove it`);
}

if (failures.length > 0) {
  console.error(`lint-screen-read-gate: ${failures.length} problem(s)`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`lint-screen-read-gate: ${exported.size} screen reads, each measured or listed`);
