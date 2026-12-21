#!/usr/bin/env node
// Prints the Jest suites that the given changed paths reach, one per line, read off the working
// tree. A path the import graph cannot place is handed to Jest's `--findRelatedTests` for that
// path, and a line on stderr says so. Usage:
//   node scripts/related-suites.mjs [--config FILE] [--projects "app dom"] PATH...

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { relatedSuites } from './lib/importGraph/relatedSuites.mjs';

const args = process.argv.slice(2);
let config = 'config/jest.config.js';
let projects = '';
const paths = [];
while (args.length > 0) {
  const a = args.shift();
  if (a === '--config') config = args.shift();
  else if (a === '--projects') projects = args.shift();
  else paths.push(a);
}

const root = process.cwd();
const listed = execFileSync(
  'git',
  [
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    'src',
    'modules',
    ':(exclude)modules/*/rust',
  ],
  { cwd: root, maxBuffer: 1 << 28 }
)
  .toString('utf8')
  .split('\0')
  .filter(Boolean);
const sources = new Map();
for (const file of listed) {
  try {
    sources.set(file, readFileSync(join(root, file)));
  } catch {
    // A file deleted in the working tree is not part of it.
  }
}

const { suites, fallback } = relatedSuites(sources, paths);
const out = new Set(suites);
if (fallback.length > 0) {
  process.stderr.write(
    `related-suites: the import graph does not hold ${fallback.join(' ')}; Jest's own selection reads them\n`
  );
  const select = projects ? ['--selectProjects', ...projects.split(/\s+/).filter(Boolean)] : [];
  const listing = execFileSync(
    'npx',
    ['jest', '--config', config, ...select, '--listTests', '--findRelatedTests', ...fallback],
    { cwd: root, maxBuffer: 1 << 28, encoding: 'utf8' }
  );
  // Jest and npx print their own lines beside the listing: only an absolute path in the tree is one.
  for (const line of listing.split('\n')) {
    if (line.startsWith(`${root}/`)) out.add(relative(root, line));
  }
}
process.stdout.write(
  [...out]
    .sort()
    .map((s) => `${s}\n`)
    .join('')
);
