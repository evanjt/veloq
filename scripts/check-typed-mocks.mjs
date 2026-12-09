#!/usr/bin/env node
// A test that mocks an engine read or a hook result with a hand-built object literal falls out
// of step when the real type gains a field: the component reads the field, the literal lacks it,
// and every suite with such a mock crashes at the landing gate. A mock built through its typed
// factory fails `tsc` where the field is added instead.
//
// Checked: the tracked test files under src/__tests__ that replace a module listed in
// scripts/lib/typedMocks.mjs and name the read it returns, and that do not import its factory.
//
// Usage: node scripts/check-typed-mocks.mjs [--root DIR]

import { indexedSources, refuseEmptyListing } from './lib/indexedSources.mjs';
import { untypedMocks } from './lib/typedMocks.mjs';

const rootFlag = process.argv.indexOf('--root');
const root = rootFlag === -1 ? process.cwd() : process.argv[rootFlag + 1];

const sources = indexedSources(root, ['src/__tests__']);
refuseEmptyListing(sources, 'Typed mock guard');

const failures = [];
for (const [file, bytes] of sources) {
  for (const entry of untypedMocks(file, bytes.toString('utf8'))) {
    failures.push(
      `${file}  mocks ${entry.mocked} without ${entry.factory} (src/__tests__/__shared__/${entry.factory}.ts)`
    );
  }
}

if (failures.length > 0) {
  console.error(`${failures.length} mock(s) of a typed read are built without its factory.`);
  console.error('');
  for (const line of failures) console.error(`  ${line}`);
  console.error('');
  console.error('Build the mocked value through the factory, so a field added to the real type');
  console.error('fails the type check there rather than crashing every suite with a literal.');
  process.exit(1);
}
