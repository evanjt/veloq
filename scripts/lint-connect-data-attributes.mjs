#!/usr/bin/env node
// A `data-*` attribute a connect page sets is a state flag, and a flag nothing reads shows
// nothing. It is read when a connect stylesheet selects it, when a test selector names it, or
// when other code under `web/connect/` looks it up (`dataset`, `getAttribute`, `closest`,
// `querySelector`).
//
// Refused: a `data-name` set in `web/connect/` TSX that none of those read.
//
// Attributes already set without a reader are listed in `scripts/connect-data-attributes-baseline.json`.
// The list only shrinks: an entry that is now read, or no longer set, is refused until it is removed.
//
// Usage: node scripts/lint-connect-data-attributes.mjs [--root DIR]

import { readFileSync } from 'node:fs';

import { treeView } from './lib/indexedSources.mjs';

const args = process.argv.slice(2);
const rootAt = args.indexOf('--root');
const root = rootAt === -1 ? process.cwd() : args[rootAt + 1];

// `data-name=` in JSX, or `'data-name':` / `"data-name":` in an object spread onto an element.
const SET = /(?:^|[\s{(,])(?:['"])?(data-[a-z][a-z0-9-]*)(?:['"])?\s*(?:=|:(?!:))/gm;
// Selectors never name an attribute set by a spread any other way, so a bare mention in a
// stylesheet, a test or a lookup counts as a reader.
const camel = (name) => name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());

const view = treeView(root, ['web/connect', 'src/__tests__', 'scripts']);
const all = ['web/connect', 'src/__tests__', 'scripts'].flatMap((dir) =>
  view.files(`${root}/${dir}`)
);
const isSource = (rel) => /\.(tsx?|jsx?)$/.test(rel);
const setters = new Map();
const readers = [];

for (const file of all) {
  const rel = file.slice(root.length + 1);
  const text = view.text(file) ?? '';
  const inConnect = rel.startsWith('web/connect/');
  if (inConnect && /\.tsx$/.test(rel)) {
    for (const match of text.matchAll(SET)) {
      if (!setters.has(match[1])) setters.set(match[1], rel);
    }
  }
  if (inConnect && rel.endsWith('.css')) readers.push(text);
  else if ((rel.startsWith('src/__tests__/') || rel.startsWith('scripts/')) && isSource(rel))
    readers.push(text);
  else if (inConnect && isSource(rel)) {
    // Lookups only: the lines that read an attribute rather than set it.
    readers.push(
      text
        .split('\n')
        .filter((line) => /dataset|getAttribute|closest|querySelector|matches\(/.test(line))
        .join('\n')
    );
  }
}

const baselinePath = new URL('./connect-data-attributes-baseline.json', import.meta.url);
const baseline = new Set(rootAt === -1 ? JSON.parse(readFileSync(baselinePath, 'utf8')) : []);
const failures = [];
for (const [name, rel] of setters) {
  const read = readers.some(
    (text) =>
      text.includes(`[${name}`) ||
      text.includes(`'${name}'`) ||
      text.includes(`"${name}"`) ||
      text.includes(`dataset.${camel(name)}`) ||
      text.includes(`dataset['${camel(name)}']`)
  );
  if (read && baseline.has(name))
    failures.push(`${name} is read now. Remove it from the baseline.`);
  if (!read && !baseline.has(name)) {
    failures.push(
      `${rel} sets ${name}, which no connect stylesheet, test selector or lookup reads. Style it, test it or remove it.`
    );
  }
}
for (const name of baseline) {
  if (!setters.has(name)) failures.push(`${name} is no longer set. Remove it from the baseline.`);
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
