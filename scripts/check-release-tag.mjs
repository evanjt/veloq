#!/usr/bin/env node
// Refuses a release tag that names another version than the tree it points at. Every publish
// that cannot be taken back (the store builds, the crate registry, the package index) runs this
// before anything is staged, so one script owns what a tag has to say.
//
// Usage: node scripts/check-release-tag.mjs <tag> [root]
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tag = process.argv[2];
const root = resolve(process.argv[3] ?? '.');
if (!tag) {
  console.error('usage: node scripts/check-release-tag.mjs <tag> [root]');
  process.exit(2);
}

const appVersion = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')).expo?.version;
if (tag !== appVersion) {
  console.error(`::error::Tag ${tag} differs from app.json version ${appVersion}.`);
  process.exit(1);
}

const check = spawnSync(
  process.execPath,
  [join(fileURLToPath(new URL('.', import.meta.url)), 'check-module-version.mjs'), root],
  { stdio: 'inherit' }
);
process.exit(check.status ?? 1);
