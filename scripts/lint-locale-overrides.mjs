#!/usr/bin/env node
// A repeated base value masks later edits to the base in a regional locale.

import { trackedText } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';
import { REGIONAL_PAIRS, repeatedKeys } from './lib/localeBundles.mjs';

const root = guardRoot(import.meta.url);

function bundle(locale) {
  const file = `src/i18n/locales/${locale}.json`;
  const text = trackedText(root, file);
  if (text === undefined) throw new Error(`Regional locale guard cannot read ${file}`);
  return JSON.parse(text);
}

const failures = REGIONAL_PAIRS.flatMap(([variant, base]) =>
  repeatedKeys(bundle(variant), bundle(base)).map((key) => `${variant}: ${key} repeats ${base}`)
);

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('Regional locale bundles contain only differing values.');
