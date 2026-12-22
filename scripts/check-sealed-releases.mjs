#!/usr/bin/env node
// A release that writes the sealed container is restored by the later-version test only for the
// rows in SEALED_RELEASES. A release with no row there passes every check, because the test loops
// over an empty table and checks nothing, and the first build that changes a record or pack reader
// ships without an opened archive from the release an athlete holds.
//
// The version is the owner of the rule: from SEALING_VERSION on, every release row owes a sealed
// row, and a build past SEALING_VERSION owes the sealing release's row and its archive files. At
// SEALING_VERSION itself the rows are not yet cut, so the table may stay empty.
//
// Usage: node scripts/check-sealed-releases.mjs [--root DIR]

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const rootFlag = process.argv.indexOf('--root');
const root = rootFlag === -1 ? process.cwd() : process.argv[rootFlag + 1];

const SEALING_VERSION = '0.5.0';
const MOD = 'modules/veloqrs/rust/veloqrs/tests/migration_support/mod.rs';
const CUT = 'examples/sealed_release_fixture.rs';

const modPath = join(root, MOD);
const source = readFileSync(modPath, 'utf8');

function table(name) {
  const block = new RegExp(`pub const ${name}: &\\[\\w+\\] = &\\[([\\s\\S]*?)\\];`).exec(source);
  if (block === null) {
    console.error(`Sealed release guard: no ${name} table found in ${MOD}`);
    process.exit(1);
  }
  return block[1];
}

const parse = (version) => {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  return m === null ? null : m.slice(1).map(Number);
};

function compare(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

const versionOf = (name) => {
  const v = /^\d+\.\d+\.\d+/.exec(name)?.[0];
  return v === undefined ? null : v;
};

const releaseRows = [...table('RELEASES').matchAll(/name: "([^"]+)"/g)].map((m) => m[1]);
const sealedBlock = table('SEALED_RELEASES');
const sealedRows = [...sealedBlock.matchAll(/name: "([^"]+)"/g)].map((m) => m[1]);
const sealedFiles = [...sealedBlock.matchAll(/include_bytes!\("([^"]+)"\)/g)].map((m) =>
  resolve(dirname(modPath), m[1])
);

const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const sealing = parse(SEALING_VERSION);
const current = parse(version);
if (current === null) {
  console.error(`Sealed release guard: package.json version "${version}" is not x.y.z`);
  process.exit(1);
}

const failures = [];
const sealedVersions = new Set(sealedRows.map(versionOf));

for (const name of releaseRows) {
  const v = versionOf(name);
  if (v === null) continue;
  if (compare(parse(v), sealing) >= 0 && !sealedVersions.has(v)) {
    failures.push(
      `${v} has a row in RELEASES but none in SEALED_RELEASES, so its archive is never opened`
    );
  }
}

if (compare(current, sealing) > 0) {
  if (!releaseRows.some((name) => versionOf(name) === SEALING_VERSION)) {
    failures.push(`${version} ships past ${SEALING_VERSION}, which has no row in RELEASES`);
  }
  if (!sealedVersions.has(SEALING_VERSION)) {
    failures.push(
      `${version} ships past ${SEALING_VERSION}, which has no row in SEALED_RELEASES in ${MOD}; ` +
        `cut its archive with ${CUT} from the ${SEALING_VERSION} tag and add the row`
    );
  }
}

for (const file of sealedFiles) {
  if (!existsSync(file)) {
    failures.push(`a SEALED_RELEASES archive is missing: ${file.slice(root.length + 1)}`);
  }
}

if (failures.length > 0) {
  console.error(`Sealed release guard: ${failures.length} failure(s) in ${MOD}`);
  for (const line of failures) console.error(`  ${line}`);
  process.exit(1);
}
