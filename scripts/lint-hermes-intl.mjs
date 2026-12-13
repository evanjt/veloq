#!/usr/bin/env node
// Hermes on Android has no `Intl.RelativeTimeFormat`, `ListFormat`, `DisplayNames`, `Segmenter`
// or `PluralRules`, and Node, where Jest runs, has all of them. A `new Intl.X(...)` of one of
// them throws "undefined cannot be used as a constructor" on the device and passes every test.
// A construction is allowed only behind a `typeof Intl.X === 'function'` check on the same
// name earlier in the file. `--root` points the lint at another tree.

import { indexedSources, refuseEmptyListing } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const root = guardRoot(import.meta.url);

const MISSING = ['RelativeTimeFormat', 'ListFormat', 'DisplayNames', 'Segmenter', 'PluralRules'];

const tracked = indexedSources(root, ['src']);
refuseEmptyListing(tracked, 'Hermes Intl guard');

const failures = [];
for (const [file, bytes] of tracked) {
  if (!/\.tsx?$/.test(file) || file.split('/').includes('__tests__')) continue;
  const text = bytes.toString('utf8');
  for (const name of MISSING) {
    const guard = new RegExp(`typeof\\s+Intl\\.${name}\\s*[!=]==?\\s*['"]function['"]`);
    const guarded = guard.exec(text);
    for (const m of text.matchAll(new RegExp(`new\\s+Intl\\.${name}\\b`, 'g'))) {
      if (guarded && guarded.index < m.index) continue;
      failures.push(`${file}:${text.slice(0, m.index).split('\n').length} new Intl.${name}`);
    }
  }
}

if (failures.length > 0) {
  console.error(`A constructor Hermes lacks is built unguarded: ${failures.length}.\n`);
  for (const f of failures) console.error(`  ${f}`);
  console.error("\nCheck `typeof Intl.X === 'function'` first, or use the app's own strings.");
  process.exit(1);
}

console.log('Hermes Intl guard: every missing-on-Hermes constructor sits behind a typeof check.');
