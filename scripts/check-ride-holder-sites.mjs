#!/usr/bin/env node
// Which source holds a ride is decided in one owner, the ride-source holder
// module, and nowhere else in the engine.
//
// A rule that decides a ride's source from its key's shape, a `LIKE` on a key
// prefix or an `intervals_id` column, is a second judge. A new source that
// meets such a rule is deleted or asked for by the wrong one. The owner modules
// may hold any number. Every other Rust file under the engine's source tree,
// and every migration, holds the count in CEILINGS below. A file over its
// ceiling names its lines, and a file under its ceiling asks for the lower
// number, so the table only moves down.
//
// Counted: an SQL `LIKE` on a `local-`, `src-` or `demo-` key prefix; the key
// prefix constants and the source-key helpers by name; and an SQL statement
// that names `intervals_id` and names `activities` or `activity_bodies` after
// FROM, INTO, UPDATE or JOIN. A statement that also names `activity_census` or
// `strength_sessions` is that table's own statement and is not counted. Test
// code, both `tests/` directories and `*tests.rs` files and `#[cfg(test)]`
// modules, is left out, and so are `//` and `--` comment lines.
//
// Usage: node scripts/check-ride-holder-sites.mjs [--root DIR] [--ceilings FILE.json]
// `--ceilings` swaps the table for a test's own, the way `--root` points the lints at a
// fixture tree. The table is read from the index in a checkout and from the disk otherwise.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { refuseEmptyListing, treeSources } from './lib/indexedSources.mjs';

const argOf = (name) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const root = resolve(argOf('--root') ?? '.');
const ceilingsFile = argOf('--ceilings');

const SCAN = 'modules/veloqrs/rust/veloqrs/src';

// The owner modules: a ride's source is decided here and may be decided here in any number.
const OWNERS = new Set([`${SCAN}/persistence/origin.rs`, `${SCAN}/persistence/ride_sources.rs`]);

// Every other file's count, as it stands. A file that holds none is not listed, so its ceiling is
// zero, and so is a new migration's. A migration that needs one of these sites names itself here
// with its reason on the line above the entry, since a migration's text is checksummed and stays.
const CEILINGS = {
  'modules/veloqrs/rust/veloqrs/src/basemap/fetch.rs': 2,
  'modules/veloqrs/rust/veloqrs/src/migrations/024_activity_intervals_id.sql': 1,
  'modules/veloqrs/rust/veloqrs/src/migrations/m20261209_010000_ride_sources.sql': 4,
  'modules/veloqrs/rust/veloqrs/src/migrations/m20261209_010200_library_sources.sql': 5,
  'modules/veloqrs/rust/veloqrs/src/migrations/m20261214_004919_phone_sources.sql': 1,
  'modules/veloqrs/rust/veloqrs/src/migrations/m20261214_010000_intervals_link_holders.sql': 2,
  'modules/veloqrs/rust/veloqrs/src/migrations/m20261214_110000_drop_intervals_id_columns.sql': 2,
  'modules/veloqrs/rust/veloqrs/src/migrations/m20261216_054331_ride_parts.sql': 20,
  'modules/veloqrs/rust/veloqrs/src/net/elevation_backfill.rs': 1,
  'modules/veloqrs/rust/veloqrs/src/net/garmin/ingest.rs': 3,
  'modules/veloqrs/rust/veloqrs/src/net/sync/process.rs': 1,
  'modules/veloqrs/rust/veloqrs/src/objects/strength.rs': 1,
  'modules/veloqrs/rust/veloqrs/src/persistence/activity/census.rs': 1,
  'modules/veloqrs/rust/veloqrs/src/persistence/activity/pooled.rs': 2,
  'modules/veloqrs/rust/veloqrs/src/persistence/activity/upstream_link.rs': 1,
  'modules/veloqrs/rust/veloqrs/src/persistence/feed_match.rs': 1,
  'modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs': 3,
  'modules/veloqrs/rust/veloqrs/src/persistence/health_session.rs': 2,
  'modules/veloqrs/rust/veloqrs/src/persistence/originals.rs': 1,
  'modules/veloqrs/rust/veloqrs/src/persistence/record_restore.rs': 3,
  'modules/veloqrs/rust/veloqrs/src/persistence/record_restore/ledger.rs': 3,
  'modules/veloqrs/rust/veloqrs/src/persistence/recorded_climbs.rs': 1,
  'modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs': 1,
  'modules/veloqrs/rust/veloqrs/src/persistence/screens/history.rs': 1,
  'modules/veloqrs/rust/veloqrs/src/persistence/streams.rs': 2,
};

const LIKE_PREFIX = /LIKE\s+'(?:local|src|demo)-[^']*%'/g;
const NAMED_RULE =
  /\b(?:LOCAL_KEY_PREFIX|SOURCE_KEY_PREFIX|GARMIN_KEY_PREFIX|FILE_KEY_PREFIX)\b|\b(?:origin_of|names_upstream_activity|ingest_intervals_id|garmin_id_of_source_key)\(/g;
const SQL_LITERAL = /"(?:[^"\\]|\\.)*"/g;
const SQL_TABLE = /\b(?:FROM|INTO|UPDATE|JOIN)\s+(\w+)/gi;

const isMigration = (file) => /\/migrations\/[^/]+\.sql$/.test(file);
const isTestFile = (file) =>
  file.includes('/tests/') || /(^|\/)tests\.rs$/.test(file) || /_tests\.rs$/.test(file);
const inScope = (file) =>
  file.startsWith(`${SCAN}/`) && ((file.endsWith('.rs') && !isTestFile(file)) || isMigration(file));

const count = (text, char) => text.split(char).length - 1;

/** The lines a Rust file keeps: no test module, no `//` comment line. Each carries its line number. */
function rustCodeLines(text) {
  const kept = [];
  let depth = 0;
  let testDepth = null;
  let pending = false;
  text.split('\n').forEach((line, index) => {
    if (testDepth === null) {
      if (/^\s*#\[cfg\(test\)\]/.test(line)) {
        pending = true;
        return;
      }
      if (pending) {
        if (!line.includes('{')) {
          if (line.includes(';')) pending = false;
          return;
        }
        testDepth = depth;
        pending = false;
      }
    }
    depth += count(line, '{') - count(line, '}');
    if (testDepth !== null) {
      if (depth <= testDepth) testDepth = null;
      return;
    }
    if (!/^\s*\/\//.test(line)) kept.push({ line: index + 1, text: line });
  });
  return kept;
}

/** The lines a migration keeps: no `--` comment line. */
function sqlCodeLines(text) {
  return text
    .split('\n')
    .map((line, index) => ({ line: index + 1, text: line }))
    .filter(({ text: line }) => !/^\s*--/.test(line));
}

/** Whether one SQL statement reads or writes `intervals_id` on activities or activity_bodies. */
function ridesColumnStatement(sql) {
  if (!/\bintervals_id\b/.test(sql)) return false;
  const tables = new Set([...sql.matchAll(SQL_TABLE)].map((match) => match[1].toLowerCase()));
  if (tables.has('activity_census') || tables.has('strength_sessions')) return false;
  return tables.has('activities') || tables.has('activity_bodies');
}

/** Every site in one file, as `{ line, what }`. */
function sitesIn(file, text) {
  const kept = isMigration(file) ? sqlCodeLines(text) : rustCodeLines(text);
  const sites = [];
  for (const { line, text: code } of kept) {
    for (const match of code.matchAll(LIKE_PREFIX)) sites.push({ line, what: match[0] });
    for (const match of code.matchAll(NAMED_RULE)) sites.push({ line, what: match[0] });
  }

  // A statement can run over several lines, so it is judged whole and reported at its first line.
  const joined = kept.map(({ text: code }) => code).join('\n');
  const starts = [];
  let offset = 0;
  for (const { text: code } of kept) {
    starts.push(offset);
    offset += code.length + 1;
  }
  const lineAt = (index) => {
    let at = 0;
    while (at + 1 < starts.length && starts[at + 1] <= index) at += 1;
    return kept[at].line;
  };
  // A migration is a run of statements, each ended by `;`, and a Rust file holds its SQL in string literals.
  const literals = isMigration(file)
    ? [...joined.matchAll(/[^;]+/g)].map((m) => ({ index: m.index, text: m[0] }))
    : [...joined.matchAll(SQL_LITERAL)].map((m) => ({ index: m.index, text: m[0] }));
  for (const literal of literals) {
    if (ridesColumnStatement(literal.text)) {
      sites.push({
        line: lineAt(literal.index),
        what: 'intervals_id on activities or activity_bodies',
      });
    }
  }
  return sites.sort((a, b) => a.line - b.line);
}

const ceilings = ceilingsFile ? JSON.parse(readFileSync(ceilingsFile, 'utf8')) : CEILINGS;
const sources = treeSources(root, [SCAN]);
refuseEmptyListing(sources, `source files under ${SCAN}`);

const counted = new Map();
for (const [file, bytes] of sources) {
  if (!inScope(file) || OWNERS.has(file)) continue;
  const sites = sitesIn(file, bytes.toString('utf8'));
  if (sites.length > 0) counted.set(file, sites);
}

const failures = [];
const files = new Set([...counted.keys(), ...Object.keys(ceilings)]);
for (const file of [...files].sort()) {
  if (OWNERS.has(file)) continue;
  const sites = counted.get(file) ?? [];
  const ceiling = ceilings[file] ?? 0;
  if (sites.length > ceiling) {
    failures.push(
      `${file} holds ${sites.length} ride-source sites, over its ceiling of ${ceiling}:`
    );
    for (const site of sites) failures.push(`  ${file}:${site.line}  ${site.what}`);
  } else if (sites.length < ceiling) {
    failures.push(
      `${file} holds ${sites.length}, under its ceiling of ${ceiling}. Lower the ceiling to ${sites.length}.`
    );
  }
}

if (failures.length > 0) {
  console.error('A ride is decided by its source in one owner, persistence/origin.rs and');
  console.error('persistence/ride_sources.rs. These sites decide it elsewhere, or a count moved');
  console.error('without its ceiling:');
  console.error(failures.join('\n'));
  process.exit(1);
}
