#!/usr/bin/env node
// The connect page reaches Mantine only through the kit in `web/connect/ui/`, so a component's
// look and behaviour is decided in one place. Its `script-src` is strict, so `ColorSchemeScript`,
// which renders an inline script, is refused everywhere.
//
// Refused: an import, dynamic import or require of a `@mantine/` package in a source file under
// `web/connect/` outside `web/connect/ui/`, and `ColorSchemeScript` in any of them.
//
// Usage: node scripts/lint-connect-mantine.mjs [--root DIR]

import { join, relative } from 'node:path';

import { treeView } from './lib/indexedSources.mjs';

const args = process.argv.slice(2);
const rootAt = args.indexOf('--root');
const root = rootAt === -1 ? process.cwd() : args[rootAt + 1];
const SOURCE = 'web/connect';
const KIT = 'web/connect/ui/';
const MANTINE = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"]@mantine\//;
const SCRIPT = /\bColorSchemeScript\b/;

const view = treeView(root, [SOURCE]);
const failures = [];
for (const path of view.files(join(root, SOURCE))) {
  const rel = relative(root, path).split('\\').join('/');
  if (!/\.(tsx?|jsx?|mjs)$/.test(rel)) continue;
  const inKit = rel.startsWith(KIT);
  view
    .text(path)
    .split('\n')
    .forEach((line, i) => {
      if (!inKit && MANTINE.test(line)) {
        failures.push(`${rel}:${i + 1} imports Mantine directly. Use the kit in ${KIT}.`);
      }
      if (SCRIPT.test(line)) {
        failures.push(
          `${rel}:${i + 1} uses ColorSchemeScript, an inline script the page's script-src blocks.`
        );
      }
    });
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
