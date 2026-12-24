#!/usr/bin/env node
// Every tracked iOS extension folder whose Swift source calls a required reason API carries a
// privacy manifest listing that API's category.
//
// Apple asks the bundle holding each executable that uses such an API to describe the use. An
// extension is its own bundle, so the app's manifest does not cover it. Only APIs the Swift in
// the tracked folders calls are checked; whether a linked library calls others is read from the
// built binary, not from source.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { guardRoot } from './lib/guardArgs.mjs';

const root = guardRoot(import.meta.url);

// Source pattern -> manifest category.
const APIS = [
  { category: 'NSPrivacyAccessedAPICategoryUserDefaults', pattern: /\bUserDefaults\b/ },
  {
    category: 'NSPrivacyAccessedAPICategoryFileTimestamp',
    pattern:
      /\b(creationDate|modificationDate|contentModificationDateKey|creationDateKey)\b|\bstat\(/,
  },
  { category: 'NSPrivacyAccessedAPICategorySystemBootTime', pattern: /\bsystemUptime\b/ },
  {
    category: 'NSPrivacyAccessedAPICategoryDiskSpace',
    pattern: /\b(volumeAvailableCapacity\w*|systemFreeSize|systemSize)\b/,
  },
];

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// An extension folder is a top-level `<name>/ios` directory.
const folders = existsSync(root)
  ? readdirSync(root)
      .map((name) => join(root, name, 'ios'))
      .filter((dir) => existsSync(dir) && statSync(dir).isDirectory())
  : [];

const problems = [];
for (const folder of folders) {
  const files = walk(folder);
  const swift = files
    .filter((f) => f.endsWith('.swift'))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
  const manifests = files
    .filter((f) => f.endsWith('PrivacyInfo.xcprivacy'))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
  for (const { category, pattern } of APIS) {
    if (pattern.test(swift) && !manifests.includes(`<string>${category}</string>`)) {
      problems.push(
        `${relative(root, folder)}: Swift calls an API in ${category} and no PrivacyInfo.xcprivacy there lists it`
      );
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
