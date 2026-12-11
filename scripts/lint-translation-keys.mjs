#!/usr/bin/env node
// A key a source file passes to `t` that the reference bundle does not hold renders as its own
// path where a label belongs, and every other locale falls back to the same missing key.
//
// Read: `t('a.b')`, `{ t }('a.b')` and a `connectPage.` key held in a table, in every `.ts` and
// `.tsx` file under `src/` (outside tests, declarations and `src/i18n/`) and `web/connect/`. A key
// counts as held when `src/i18n/locales/en-GB.json` has it, or has its `_one` or `_other` form.

import { refuseEmptyListing, treeSources } from './lib/indexedSources.mjs';

const rootFlag = process.argv.indexOf('--root');
const root = rootFlag === -1 ? process.cwd() : process.argv[rootFlag + 1];

const REFERENCE_FILE = 'src/i18n/locales/en-GB.json';
const PATTERNS = [
  /\bt\(\s*['"`]([a-zA-Z0-9_.]+)['"`]/g,
  /\{\s*t\s*\}\s*\(\s*['"`]([a-zA-Z0-9_.]+)['"`]/g,
  /['"`](connectPage\.[a-zA-Z0-9_.]+)['"`]/g,
];

function flatten(value, prefix = '', out = new Set()) {
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === 'object' && !Array.isArray(child)) flatten(child, path, out);
    else out.add(path);
  }
  return out;
}

/** Whether `file` is a source file the app or the connect page ships. */
export function isShippedSource(file) {
  if (!/\.tsx?$/.test(file) || file.endsWith('.d.ts')) return false;
  if (file.startsWith('web/connect/')) return true;
  return (
    file.startsWith('src/') &&
    !file.includes('/__tests__/') &&
    !/\.test\.tsx?$/.test(file) &&
    !file.startsWith('src/i18n/') &&
    !file.includes('/i18n/')
  );
}

/** The keys a line passes to `t`, in the shapes the app writes them. */
export function keysOnLine(line) {
  const keys = [];
  for (const pattern of PATTERNS) {
    for (const match of line.matchAll(pattern)) {
      const key = match[1];
      if (!key.startsWith('_') && !/^\d/.test(key) && key.includes('.')) keys.push(key);
    }
  }
  return keys;
}

const sources = treeSources(root, ['src', 'web/connect']);
refuseEmptyListing(sources, 'Translation keys guard');

const reference = sources.get(REFERENCE_FILE);
if (!reference) {
  console.error(`${REFERENCE_FILE} is not in the tree`);
  process.exit(1);
}
const held = flatten(JSON.parse(reference.toString('utf8')));

const missing = new Map();
for (const [file, bytes] of sources) {
  if (!isShippedSource(file)) continue;
  bytes
    .toString('utf8')
    .split('\n')
    .forEach((line, index) => {
      for (const key of keysOnLine(line)) {
        if (held.has(key) || held.has(`${key}_one`) || held.has(`${key}_other`)) continue;
        if (!missing.has(key)) missing.set(key, []);
        missing.get(key).push(`${file}:${index + 1}`);
      }
    });
}

if (missing.size > 0) {
  console.error('A translation key used in source is not in the reference bundle:\n');
  for (const [key, places] of missing) console.error(`  ${key}  (${places.join(', ')})`);
  process.exit(1);
}
console.log(`Translation keys: every key used in source is held by ${REFERENCE_FILE}.`);
