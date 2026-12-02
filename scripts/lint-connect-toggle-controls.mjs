#!/usr/bin/env node
// A filter chip and a segmented control are choices, not actions. The kit draws them in
// `web/connect/ui/Chip.tsx` and `web/connect/ui/SegmentedControl.tsx` from their own elements
// and styles, so neither takes the look of `ui/Button.tsx`, whose variants are the page's
// actions.
//
// Refused: either file importing the kit's `Button`, or Mantine's `Button` or `ActionIcon`.
//
// Usage: node scripts/lint-connect-toggle-controls.mjs [--root DIR]

import { join } from 'node:path';

import { treeView } from './lib/indexedSources.mjs';

const args = process.argv.slice(2);
const rootAt = args.indexOf('--root');
const root = rootAt === -1 ? process.cwd() : args[rootAt + 1];
const FILES = ['web/connect/ui/Chip.tsx', 'web/connect/ui/SegmentedControl.tsx'];
const ACTION = [
  /import[^;]*\bButton\b[^;]*from\s*['"]@mantine\//s,
  /import[^;]*\bActionIcon\b[^;]*from\s*['"]@mantine\//s,
  /from\s*['"]\.\/Button['"]/,
  /<(Kit)?Button[\s.>]/,
];

const view = treeView(root, ['web/connect/ui']);
const failures = [];
for (const rel of FILES) {
  const text = view.text(join(root, rel));
  for (const pattern of ACTION) {
    if (pattern.test(text)) {
      failures.push(`${rel} draws its choice with a button. A chip or segment is not an action.`);
      break;
    }
  }
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
