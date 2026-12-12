#!/usr/bin/env node
// The card shadow belongs to the feed's tap-to-open cards, the activity and summary cards and the
// skeleton that stands in for one. Every other card is flat, tinted or floating. A `raised` card
// elsewhere, or a `variant` chosen by an expression the guard cannot read, lets the shadow spread.
//
// Refused, in each non-test file under `src/`:
//  - `<Card variant="raised">` outside the feed files below;
//  - a `variant={...}` expression on `Card` or `ChartCard` outside the chart card and the gallery.
// There is no baseline.

import { join, relative } from 'node:path';
import ts from 'typescript';

import { treeView } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const ROOT = guardRoot(import.meta.url);

const RAISED_ALLOWED = new Set([
  'src/features/activity/components/ActivityCard.tsx',
  'src/features/home/components/SummaryCard.tsx',
  'src/features/strength/components/StrengthActivityCard.tsx',
  'src/shared/ui/Shimmer.tsx',
]);
const EXPRESSION_ALLOWED = new Set([
  'src/shared/ui/ChartCard.tsx',
  'src/shared/gallery/registry.tsx',
]);
const CARDS = new Set(['Card', 'ChartCard']);

function offences(file, text, rel) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (CARDS.has(node.tagName.getText(source))) {
        for (const attr of node.attributes.properties) {
          if (!ts.isJsxAttribute(attr) || attr.name.getText(source) !== 'variant') continue;
          const init = attr.initializer;
          const literal =
            init && ts.isStringLiteral(init)
              ? init.text
              : init &&
                  ts.isJsxExpression(init) &&
                  init.expression &&
                  ts.isStringLiteralLike(init.expression)
                ? init.expression.text
                : null;
          const line = source.getLineAndCharacterOfPosition(attr.getStart(source)).line + 1;
          if (literal === null && !EXPRESSION_ALLOWED.has(rel)) {
            found.push(`${rel}:${line}  variant is an expression`);
          } else if (literal === 'raised' && !RAISED_ALLOWED.has(rel)) {
            found.push(`${rel}:${line}  variant="raised" outside the feed's tap-to-open cards`);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const tree = treeView(ROOT, ['src']);
const bad = [];
for (const file of tree.files(
  join(ROOT, 'src'),
  (rel) => /\.tsx$/.test(rel) && !rel.split('/').includes('node_modules')
)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (rel.startsWith('src/__tests__/')) continue;
  bad.push(...offences(file, tree.text(file), rel));
}

if (bad.length === 0) {
  console.log('card shadow guard: no raised card outside the feed.');
  process.exit(0);
}
console.error('The card shadow stays on the feed cards. Use flat, tinted or floating.\n');
for (const line of bad) console.error(`  ${line}`);
process.exit(1);
