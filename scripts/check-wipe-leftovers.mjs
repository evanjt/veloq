#!/usr/bin/env node
// Judge a pulled copy of the app's storage after Delete library.
//
// Usage: node scripts/check-wipe-leftovers.mjs --mirror DIR --keys FILE [--allowlist FILE]
//   --mirror     a directory holding every file left on the phone, at its device path
//   --keys       a text file with one settings key or preference key per line
//   --allowlist  scripts/wipe-leftover-allowlist.json by default
// VELOQ_WIPE_MARKERS: the seeded athlete's rare names and coordinates, separated by newlines.
//
// The exit is 1 when anything is left that the allowlist does not name, and 2 on a bad call.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { leftovers } from './lib/deviceLeftovers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const flag = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : process.argv[i + 1];
};
const mirror = flag('--mirror');
const keysFile = flag('--keys');
if (!mirror || !keysFile) {
  console.error('usage: check-wipe-leftovers.mjs --mirror DIR --keys FILE [--allowlist FILE]');
  process.exit(2);
}
const allowlist = JSON.parse(
  readFileSync(resolve(flag('--allowlist', join(here, 'wipe-leftover-allowlist.json'))), 'utf8')
);

const files = [];
const contents = {};
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else {
      const rel = relative(mirror, full).split('\\').join('/');
      files.push(rel);
      contents[rel] = readFileSync(full);
    }
  }
};
walk(resolve(mirror));

const markers = (process.env.VELOQ_WIPE_MARKERS ?? '').split('\n').filter(Boolean);
if (markers.length === 0) {
  console.error('VELOQ_WIPE_MARKERS is empty: the seeded athlete has no marker to look for');
  process.exit(2);
}
const settingsKeys = readFileSync(keysFile, 'utf8').split('\n').filter(Boolean);
const found = leftovers({ files, settingsKeys, contents }, { ...allowlist, markers });
for (const { kind, subject } of found)
  console.error(`left after Delete library (${kind}): ${subject}`);
if (found.length > 0) process.exit(1);
console.log(
  `nothing left outside the allowlist: ${files.length} files, ${settingsKeys.length} keys`
);
