#!/usr/bin/env node
// The connect page says a failure through `Alert` in `web/connect/ui/`, which pairs the error
// tone with a mark and announces it. A page that writes `role="alert"` itself draws its refusal
// as plain text, unlike a failed read.
//
// Refused: `role="alert"` in a `.tsx` file under `web/connect/` outside `web/connect/ui/`.
//
// Usage: node scripts/lint-connect-alert-owner.mjs [--root DIR]

import { join, relative } from 'node:path';

import { treeView } from './lib/indexedSources.mjs';

const args = process.argv.slice(2);
const rootAt = args.indexOf('--root');
const root = rootAt === -1 ? process.cwd() : args[rootAt + 1];
const SOURCE = 'web/connect';
const KIT = 'web/connect/ui/';
const ALERT = /role\s*=\s*["{'`]+alert\b/;

const view = treeView(root, [SOURCE]);
const failures = [];
for (const path of view.files(join(root, SOURCE))) {
  const rel = relative(root, path).split('\\').join('/');
  if (!rel.endsWith('.tsx') || rel.startsWith(KIT)) continue;
  view
    .text(path)
    .split('\n')
    .forEach((line, i) => {
      if (ALERT.test(line)) {
        failures.push(`${rel}:${i + 1} writes role="alert". Use Alert from ${KIT}.`);
      }
    });
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
