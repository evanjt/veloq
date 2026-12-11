#!/usr/bin/env node
// The connect page reaches Mantine only through the kit in `web/connect/ui/`, so a component's
// look and behaviour is decided in one place. Its `script-src` is strict, so `ColorSchemeScript`,
// which renders an inline script, is refused everywhere.
//
// Refused: an import, dynamic import or require of a `@mantine/` package in a source file under
// `web/connect/` outside `web/connect/ui/`, and `ColorSchemeScript` in any of them.
//
// The kit's stylesheet is imported one component at a time in `web/connect/connect.css`, so the
// page carries only what it draws, or in a deferred sheet under `web/connect/sheets/` that the
// component loads before it draws. Refused: the whole `@mantine/core` stylesheet in any of them,
// and a component the kit imports from `@mantine/core` whose own stylesheet none of them imports.
//
// Usage: node scripts/lint-connect-mantine.mjs [--root DIR]

import { existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { treeView } from './lib/indexedSources.mjs';

const args = process.argv.slice(2);
const rootAt = args.indexOf('--root');
const root = rootAt === -1 ? process.cwd() : args[rootAt + 1];
const SOURCE = 'web/connect';
const KIT = 'web/connect/ui/';
const MANTINE = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"]@mantine\//;
const SCRIPT = /\bColorSchemeScript\b/;

const CORE_STYLES = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'node_modules/@mantine/core/styles'
);
const STYLESHEET = 'web/connect/connect.css';
const CORE_IMPORT = /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]@mantine\/core['"]/g;

const view = treeView(root, [SOURCE]);
const failures = [];
const kitComponents = new Map();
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

for (const path of view.files(join(root, SOURCE))) {
  const rel = relative(root, path).split('\\').join('/');
  if (!rel.startsWith(KIT) || !/\.(tsx?|jsx?|mjs)$/.test(rel)) continue;
  for (const match of view.text(path).matchAll(CORE_IMPORT)) {
    for (const entry of match[1].split(',')) {
      const name = entry
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0];
      if (name && !kitComponents.has(name)) kitComponents.set(name, rel);
    }
  }
}

const SHEETS = 'web/connect/sheets/';
const stylesheets = view.files(join(root, SOURCE)).filter((path) => {
  const rel = relative(root, path).split('\\').join('/');
  return rel === STYLESHEET || (rel.startsWith(SHEETS) && rel.endsWith('.css'));
});
const main = stylesheets.find((path) => relative(root, path).split('\\').join('/') === STYLESHEET);
if (main) {
  const css = stylesheets.map((path) => view.text(path)).join('\n');
  for (const path of stylesheets) {
    const rel = relative(root, path).split('\\').join('/');
    view
      .text(path)
      .split('\n')
      .forEach((line, i) => {
        if (/@import\s+(?:url\()?['"]@mantine\/core\/styles(?:\.layer)?\.css['"]/.test(line)) {
          failures.push(
            `${rel}:${i + 1} imports the whole kit stylesheet. Import the component stylesheets under @mantine/core/styles/.`
          );
        }
      });
  }
  for (const [name, from] of kitComponents) {
    if (!existsSync(join(CORE_STYLES, `${name}.layer.css`))) continue;
    if (!css.includes(`@mantine/core/styles/${name}.layer.css`)) {
      failures.push(
        `${STYLESHEET} ${name} has no import of its stylesheet, here or in a sheet under ${SHEETS}, and ${from} draws it.`
      );
    }
  }
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
