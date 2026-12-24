#!/usr/bin/env node
// A connect page writes a climb, a temperature or a body weight through `climb`, `temperature`
// and `weight` in `web/connect/format.ts`, which follow the athlete's unit system. A page that
// ends a number with a literal `m`, `°C` or `kg` shows metric to an athlete who reads imperial,
// beside charts and tiles that convert. `format.ts` is the owner and is outside the check.
//
// Refused in `web/connect/`: a template that ends `${...} °C` or `${...} kg`, a
// `unit: 'kg'`, `unit: 'm'` or `unit: '°C'` field, and a `whole(..., 'm')` call.
//
// Usage: node scripts/lint-connect-unit-text.mjs [--root DIR]

import { treeView } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const root = guardRoot(import.meta.url);

const OWNER = 'web/connect/format.ts';
const LITERAL_UNIT = [
  /\$\{[^}]*\}\s?(kg|°C)`/,
  /\bunit:\s*'(m|kg|°C)'/,
  /\bwhole\([^)]*,\s*'(m|kg|°C)'\)/,
];

const view = treeView(root, ['web/connect']);
const failures = [];

for (const file of view.files(`${root}/web/connect`, (rel) => /\.(tsx?|jsx?)$/.test(rel))) {
  const rel = file.slice(root.length + 1);
  if (rel === OWNER) continue;
  (view.text(file) ?? '').split('\n').forEach((line, index) => {
    if (!LITERAL_UNIT.some((pattern) => pattern.test(line))) return;
    failures.push(
      `${rel}:${index + 1} writes a metric unit by hand. Write it with climb, temperature or weight from web/connect/format.ts.`
    );
  });
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
