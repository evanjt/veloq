#!/usr/bin/env node
// `Card` is the app's one container: one radius, one shadow, one dark ground. A component that
// draws its own, a rounded box on a surface or wash colour, or a card elevation called by hand,
// gives its card a different edge from the cards beside it.
//
// This is a ratchet. `scripts/local-card-surface-baseline.json` holds the count each file still
// carries. A file above its baseline fails, a file the baseline never listed fails, and a file
// the tree has already beaten fails with the number to paste back.
//
// Counted, in each non-test file under `src/` outside `src/shared/ui/Card.tsx`:
//  - a style object that sets a `borderRadius` from the layout radii and a `backgroundColor`
//    naming a surface, an overlay wash, a verdict fill or the mark colour;
//  - a call to `raised(`, the elevation roles `Card` applies to its floating form.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { settleRatchet } from './lib/baselineRatchet.mjs';
import { treeView } from './lib/indexedSources.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const flagValue = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : resolve(process.argv[i + 1]);
};

const ROOT = flagValue('--root', join(HERE, '..'));
const BASELINE_FILE = flagValue('--baseline', join(HERE, 'local-card-surface-baseline.json'));
const WRITE = process.argv.includes('--write');
const EXEMPT = ['src/shared/ui/Card.tsx', 'src/shared/ui/elevatedGround.ts', 'src/__tests__/'];

const RADIUS = /^layout\.borderRadius(?:Sm|Md|Lg|Xl)?$/;
const GROUND = /surface|overlay|verdictFill|markCyan/i;

const propertyNamed = (object, name) =>
  object.properties.find(
    (p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === name
  );

function countIn(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let n = 0;
  const visit = (node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const radius = propertyNamed(node, 'borderRadius');
      const ground = propertyNamed(node, 'backgroundColor');
      if (
        radius &&
        ground &&
        RADIUS.test(radius.initializer.getText(source)) &&
        GROUND.test(ground.initializer.getText(source))
      ) {
        n += 1;
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      if (node.expression.text === 'raised') n += 1;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return n;
}

const tree = treeView(ROOT, ['src']);
const counts = {};
for (const file of tree.files(
  join(ROOT, 'src'),
  (rel) => /\.tsx$/.test(rel) && !rel.split('/').includes('node_modules')
)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (EXEMPT.some((prefix) => rel.startsWith(prefix))) continue;
  const hits = countIn(file, tree.text(file));
  if (hits > 0) counts[rel] = hits;
}

const total = () => Object.values(counts).reduce((a, b) => a + b, 0);

if (WRITE) {
  writeFileSync(BASELINE_FILE, JSON.stringify(counts, null, 2) + '\n');
  console.log(
    `local card surface baseline written: ${total()} across ${Object.keys(counts).length} files`
  );
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));
const over = [];
const under = [];
for (const [file, n] of Object.entries(counts)) {
  const allowed = baseline[file] ?? 0;
  if (n > allowed) over.push([file, n, allowed]);
  else if (n < allowed) under.push([file, n, allowed]);
}
for (const file of Object.keys(baseline)) {
  if (!(file in counts)) under.push([file, 0, baseline[file]]);
}

if (over.length === 0 && under.length === 0) {
  console.log(
    `local card surface guard: ${total()} across ${Object.keys(counts).length} files, all at baseline.`
  );
  process.exit(0);
}

if (over.length > 0) {
  console.error('A card surface drawn outside Card. Render Card from src/shared/ui/Card, or');
  console.error('lower another file to pay for it.\n');
  for (const [file, n, allowed] of over) {
    console.error(`  ${file}  ${n}, baseline ${allowed}`);
  }
}
process.exit(
  settleRatchet({
    over,
    under,
    line: ([file, n, allowed]) => `  ${file}  ${n}, baseline ${allowed}`,
    writeCommand: 'npm run lint:local-card-surfaces -- --write',
  })
);
