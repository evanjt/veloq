#!/usr/bin/env node
// Every SQLite file opens through persistence::library_file, never a bare rusqlite open.
//
// A library connection opened outside the one opener misses whatever the opener does for the
// library, today its flags and tomorrow its key, and a keyed library then reads as damaged and is
// set aside. Test code and in-memory connections are exempt.

import { join, resolve } from 'node:path';
import { treeSources } from './lib/indexedSources.mjs';

const sourceRoot = process.argv.includes('--root')
  ? process.argv[process.argv.indexOf('--root') + 1]
  : 'modules/veloqrs/rust/veloqrs/src';
const owner = /(^|\/)persistence\/library_file\.rs$/;
const testFile = /(^|\/)(tests|test_[^/]*|[^/]*_tests?)(\.rs|\/)|(^|\/)tests?\.rs$/;
const bareOpen = /\bConnection::(?:open|open_with_flags)\s*\(/;

function rustSources(dir) {
  const fromRepository = !process.argv.includes('--root');
  const sources = fromRepository ? treeSources(process.cwd(), [dir]) : treeSources(resolve(dir));
  return [...sources]
    .filter(([name]) => name.endsWith('.rs'))
    .map(([name, bytes]) => ({
      path: fromRepository ? name : join(dir, name),
      source: bytes.toString('utf8'),
    }));
}

const failures = [];
for (const { path, source } of rustSources(sourceRoot)) {
  if (owner.test(path) || testFile.test(path)) continue;
  const lines = source.split('\n');
  // Test modules sit at the end of a file, after a top-level `#[cfg(test)]`.
  const firstTest = lines.findIndex((line) => /^#\[cfg\(test\)\]/.test(line));
  const end = firstTest === -1 ? lines.length : firstTest;
  for (let index = 0; index < end; index += 1) {
    const code = lines[index].replace(/\/\/.*$/, '');
    if (bareOpen.test(code)) failures.push(`${path}:${index + 1}: ${lines[index].trim()}`);
  }
}

if (failures.length) {
  console.error(
    'open a library file with library_file::open_library, a foreign one with open_foreign:'
  );
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
