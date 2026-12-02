#!/usr/bin/env node
// A control with no text on the connect page is the kit's `IconButton`, which requires a label
// and draws an svg icon. A page `Button` whose only content is one typed character (a cross, a
// minus, an arrow) or a bare svg is refused.
//
// Usage: node scripts/lint-connect-icon-buttons.mjs [--root DIR]

import { join, relative } from 'node:path';

import { treeView } from './lib/indexedSources.mjs';

const args = process.argv.slice(2);
const rootAt = args.indexOf('--root');
const root = rootAt === -1 ? process.cwd() : args[rootAt + 1];
const SOURCE = 'web/connect';
const KIT = 'web/connect/ui/';
// The whole content of a Button: a single character that is neither a letter, a digit nor a
// brace, or an svg element alone.
const BUTTON =
  /<Button\b(?:=>|[^>])*>\s*(?:[^\p{L}\p{N}\s<>{}]|<svg\b[\s\S]*?(?:<\/svg>|\/>))\s*<\/Button>/gu;

const view = treeView(root, [SOURCE]);
const failures = [];
for (const path of view.files(join(root, SOURCE))) {
  const rel = relative(root, path).split('\\').join('/');
  if (!rel.endsWith('.tsx') || rel.startsWith(KIT)) continue;
  const text = view.text(path);
  for (const match of text.matchAll(BUTTON)) {
    const line = text.slice(0, match.index).split('\n').length;
    failures.push(
      `${rel}:${line}: a Button holding only a glyph or an svg. Use IconButton from ${KIT}, which names it and draws an icon.`
    );
  }
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
