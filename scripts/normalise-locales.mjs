#!/usr/bin/env node
// Puts every locale bundle back in shape: keys in the order en-GB has them, no key en-GB lacks
// (a plural form beyond en-GB's `_one` and `_other` counts as its stem), and no regional value
// equal to its base. en-GB itself is the reference and is not rewritten. `--check` lists what
// would change and exits 1 instead of writing.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LOCALES_DIR,
  REFERENCE,
  REGIONAL_PAIRS,
  dropRepeats,
  orderLikeReference,
} from './lib/localeBundles.mjs';

const rootFlag = process.argv.indexOf('--root');
const root = rootFlag === -1 ? process.cwd() : process.argv[rootFlag + 1];
const check = process.argv.includes('--check');

const dir = join(root, LOCALES_DIR);
const read = (locale) => JSON.parse(readFileSync(join(dir, `${locale}.json`), 'utf8'));
const locales = readdirSync(dir)
  .filter((name) => name.endsWith('.json'))
  .map((name) => name.slice(0, -'.json'.length));

const reference = read(REFERENCE);
const baseOf = new Map(REGIONAL_PAIRS);
const changed = [];

for (const locale of locales) {
  if (locale === REFERENCE) continue;
  const file = join(dir, `${locale}.json`);
  const before = readFileSync(file, 'utf8');
  let bundle = orderLikeReference(JSON.parse(before), reference);
  const base = baseOf.get(locale);
  if (base) bundle = dropRepeats(bundle, orderLikeReference(read(base), reference));
  const after = `${JSON.stringify(bundle, null, 2)}\n`;
  if (after === before) continue;
  changed.push(locale);
  if (!check) writeFileSync(file, after);
}

if (check && changed.length > 0) {
  console.error(`Locale bundles out of shape: ${changed.join(', ')}`);
  process.exit(1);
}
console.log(
  changed.length === 0
    ? 'Locale bundles are in shape.'
    : `Normalised ${changed.length} locale bundles: ${changed.join(', ')}`
);
