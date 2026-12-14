#!/usr/bin/env node
// A suite that defines its own `contrastRatio` measures the token and skips the
// compositing `src/__tests__/__shared__/contrast.ts` does for a translucent ink
// or a style opacity, so a colour that fails on screen passes the local copy.
// Every suite imports the shared helper instead.

import { join, relative } from 'node:path';
import { treeView } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const ROOT = guardRoot(import.meta.url);
const tree = treeView(ROOT, ['src/__tests__']);

const DEFINITION =
  /^\s*(?:export\s+)?(?:function\s+contrastRatio\w*\s*\(|const\s+contrastRatio\w*\s*=)/;

const failures = [];
const files = tree.files(
  join(ROOT, 'src/__tests__'),
  (rel) => /\.(ts|tsx)$/.test(rel) && !rel.includes('/__shared__/') && !rel.includes('node_modules')
);
for (const file of files) {
  tree
    .text(file)
    .split('\n')
    .forEach((line, i) => {
      if (DEFINITION.test(line)) {
        failures.push(
          `${relative(ROOT, file).split('\\').join('/')}:${i + 1} defines its own contrast ratio`
        );
      }
    });
}

if (failures.length > 0) {
  console.error(`Local contrast helpers: ${failures.length}.`);
  console.error('Import contrastRatio and composite from @/__tests__/__shared__/contrast.\n');
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
