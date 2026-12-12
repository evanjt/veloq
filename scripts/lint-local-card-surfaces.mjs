#!/usr/bin/env node
// `Card` is the app's one container: one radius, one shadow, one dark ground. A component that
// draws its own, a rounded box on a surface or wash colour, or a card elevation called by hand,
// gives its card a different edge from the cards beside it.
//
// This is a ratchet. `scripts/baselines/local-card-surface-baseline.json` holds the count each file still
// carries. A file above its baseline fails, a file the baseline never listed fails, and a file
// the tree has already beaten fails with the number to paste back.
//
// Counted, in each non-test file under `src/` outside `src/shared/ui/Card.tsx`:
//  - a style object that sets a `borderRadius` from the layout radii and a `backgroundColor`
//    naming a surface, an overlay wash, a verdict fill or the mark colour;
//  - a call to `raised(`, the elevation roles `Card` applies to its floating form.

import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { fileCountRatchet } from './lib/baselineRatchet.mjs';
import { treeView } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const flagValue = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : resolve(process.argv[i + 1]);
};

const ROOT = guardRoot(import.meta.url);
const BASELINE_FILE = flagValue(
  '--baseline',
  join(HERE, 'baselines', 'local-card-surface-baseline.json')
);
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

process.exit(
  fileCountRatchet({
    counts,
    baselineFile: BASELINE_FILE,
    label: 'local card surface guard',
    header: [
      'A card surface drawn outside Card. Render Card from src/shared/ui/Card, or',
      'lower another file to pay for it.',
      '',
    ],
    writeCommand: 'npm run guard -- lint:local-card-surfaces --write',
    write: WRITE,
  })
);
