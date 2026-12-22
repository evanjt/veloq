#!/usr/bin/env node
// The connect page keeps browser storage in one module.
//
// `web/connect/storage.ts` declares every localStorage and sessionStorage key with what it
// belongs to. A file that reaches those, IndexedDB or the cache API on its own keeps something
// the athlete's one erase never reaches. The key store, the copy's store and the service
// worker are the other owners, each of a store of its own.
//
// Usage: node scripts/check-connect-storage-sites.mjs [--root DIR]

import { resolve } from 'node:path';

import { refuseEmptyListing, treeSources } from './lib/indexedSources.mjs';

const rootArg = process.argv.indexOf('--root');
const root = resolve(rootArg < 0 ? '.' : process.argv[rootArg + 1]);

const ALLOWED = new Set([
  'web/connect/storage.ts',
  'web/connect/keys.ts',
  'web/connect/copyStore.ts',
  'web/connect/sw.ts',
]);
const APIS = /\b(?:localStorage|sessionStorage|indexedDB|caches)\b/;

const sources = treeSources(root, ['web/connect']);
refuseEmptyListing(sources, 'source files under web/connect');

const offenders = [...sources]
  .filter(([file]) => /\.tsx?$/.test(file) && !/\.d\.ts$/.test(file))
  .filter(([file]) => !ALLOWED.has(file))
  .filter(([, bytes]) =>
    bytes
      .toString('utf8')
      .split('\n')
      .some((line) => !/^\s*(\/\/|\*|\/\*)/.test(line) && APIS.test(line))
  )
  .map(([file]) => file);

if (offenders.length) {
  console.error(`Browser storage is reached outside its owner: ${offenders.join(', ')}`);
  process.exit(1);
}
