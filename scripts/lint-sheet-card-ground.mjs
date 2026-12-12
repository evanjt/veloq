#!/usr/bin/env node
// A sheet body sits on the sheet's own ground and holds no card. It may hold one tinted panel,
// a wash with no shadow or edge, for the one figure set apart; every other block groups by the
// gap and a hairline divider.
//
// In the sheet routes under `src/app/sheets/`, the feature content components under
// `src/features/*/components/content/` and the feature files named `*Sheet.tsx`, a `<Card` whose
// variant is not the literal `tinted` is refused, and so is a second `<Card` in one file.
// The map sheet cards in `src/shared/app/MapSheetCards.tsx` are outside this scope.

import { join } from 'node:path';
import { treeView } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const ROOT = guardRoot(import.meta.url);

const tree = treeView(ROOT, ['src']);
const inScope = (rel) =>
  /\.tsx$/.test(rel) &&
  (rel.startsWith('src/app/sheets/') ||
    /^src\/features\/[^/]+\/components\/(?:.+\/)?content\//.test(rel) ||
    /^src\/features\/.+Sheet\.tsx$/.test(rel));

const OPENING = /<Card(?=[\s/>])((?:[^>{]|\{[^}]*\})*)>/g;
const TINTED = /\bvariant="tinted"/;

const refused = [];
for (const file of tree.files(join(ROOT, 'src'), (rel) => inScope(rel))) {
  const rel = file
    .slice(ROOT.length + 1)
    .split('\\')
    .join('/');
  const text = tree.text(file) ?? '';
  const tags = [...text.matchAll(OPENING)];
  for (const tag of tags) {
    if (!TINTED.test(tag[1])) {
      refused.push(`${rel}:${lineOf(text, tag.index)} a card whose variant is not "tinted"`);
    }
  }
  if (tags.length > 1) {
    refused.push(`${rel}:${lineOf(text, tags[1].index)} a second card in one sheet file`);
  }
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

if (refused.length === 0) {
  console.log('sheet card guard: no card ground in a sheet body.');
  process.exit(0);
}
console.error('A sheet body holds no card and at most one tinted panel. Put the content on the');
console.error('sheet ground and group blocks by a gap and a hairline Divider:\n');
for (const line of refused) console.error(`  ${line}`);
process.exit(1);
