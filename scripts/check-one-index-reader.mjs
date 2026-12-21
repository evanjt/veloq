#!/usr/bin/env node
// One walk over the git index reads file bytes: `scripts/lib/indexedSources.mjs`.
//
// A second copy of the `git cat-file --batch` pass carries its own reading of the
// `<sha> <type> <size>` headers, and a defect fixed in one copy stays in the other.
//
// Usage: node scripts/check-one-index-reader.mjs [--root DIR]

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const rootArg = process.argv.indexOf('--root');
const root = resolve(rootArg < 0 ? '.' : process.argv[rootArg + 1]);
const scripts = join(root, 'scripts');
const helper = join(scripts, 'lib', 'indexedSources.mjs');

const READS_THE_INDEX = /cat-file['"]?\s*,\s*['"]--batch/;

const scriptFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return scriptFiles(full);
    return /\.(mjs|ts)$/.test(entry.name) ? [full] : [];
  });

const copies = scriptFiles(scripts)
  .filter((file) => file !== helper && READS_THE_INDEX.test(readFileSync(file, 'utf8')))
  .map((file) => relative(scripts, file));

if (copies.length > 0) {
  console.error(
    `check:one-index-reader: ${copies.join(', ')} walk a cat-file batch. Read through scripts/lib/indexedSources.mjs.`
  );
  process.exit(1);
}
if (!READS_THE_INDEX.test(readFileSync(helper, 'utf8'))) {
  console.error(
    'check:one-index-reader: scripts/lib/indexedSources.mjs no longer walks a cat-file batch, so this guard finds nothing.'
  );
  process.exit(1);
}
