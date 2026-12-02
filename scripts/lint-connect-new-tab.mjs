#!/usr/bin/env node
// A link that opens a new tab says so. The kit's `ExternalLink` in `web/connect/ui/Button.tsx`
// draws the icon and the words a screen reader reads, so it is the only place that sets
// `target="_blank"`.
//
// Refused: `target="_blank"` or `target: '_blank'` in `web/connect/` outside `ui/`.
//
// Usage: node scripts/lint-connect-new-tab.mjs [--root DIR]

import { treeView } from './lib/indexedSources.mjs';

const args = process.argv.slice(2);
const rootAt = args.indexOf('--root');
const root = rootAt === -1 ? process.cwd() : args[rootAt + 1];
const NEW_TAB = /target\s*[=:]\s*\{?\s*['"]_blank['"]/;

const view = treeView(root, ['web/connect']);
const failures = [];
for (const file of view.files(`${root}/web/connect`, (rel) => /\.(tsx?|jsx?)$/.test(rel))) {
  const rel = file.slice(root.length + 1);
  if (rel.startsWith('web/connect/ui/')) continue;
  if (NEW_TAB.test(view.text(file) ?? '')) {
    failures.push(`${rel} opens a new tab itself. Use ExternalLink, which says so.`);
  }
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
