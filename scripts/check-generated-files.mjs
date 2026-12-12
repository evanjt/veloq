#!/usr/bin/env node
// scripts/lib/generated-files.txt lists the files a landing regenerates from the merged tree.
// A merge keeps this side's text of each one only when .gitattributes marks it
// `merge=regenerated`, so a listed file without the attribute merges as text and conflicts
// whenever two branches change it.
//
// Usage: node scripts/check-generated-files.mjs [--root DIR]

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { gitFreeEnv } from './lib/indexedSources.mjs';

const rootFlag = process.argv.indexOf('--root');
const root = rootFlag === -1 ? process.cwd() : process.argv[rootFlag + 1];

const listed = readFileSync(join(root, 'scripts/lib/generated-files.txt'), 'utf8')
  .split('\n')
  .filter((line) => line !== '');
if (listed.length === 0) {
  console.error('scripts/lib/generated-files.txt lists no file.');
  process.exit(1);
}

const out = execFileSync('git', ['check-attr', '-z', 'merge', '--', ...listed], {
  cwd: root,
  env: gitFreeEnv(),
  encoding: 'utf8',
});
const fields = out.split('\0');
const failures = [];
for (let i = 0; i + 2 < fields.length; i += 3) {
  if (fields[i + 2] !== 'regenerated') failures.push(`${fields[i]}  merge=${fields[i + 2]}`);
}

if (failures.length > 0) {
  console.error(`${failures.length} regenerated file(s) are not marked merge=regenerated.`);
  console.error('');
  for (const line of failures) console.error(`  ${line}`);
  console.error('');
  console.error('Add a `<path> merge=regenerated` line to .gitattributes for each one.');
  process.exit(1);
}
