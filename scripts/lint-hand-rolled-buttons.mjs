#!/usr/bin/env node
// The app has one Button, at `src/shared/ui/Button.tsx`. The sweep of the call
// sites onto it was never done, so the shared `Button` is read in two files
// while `TouchableOpacity` is rendered 265 times across 101 files and the same
// tap gives a different shape, colour and feedback on each screen.
//
// Demanding zero would fail every commit, so this is a ratchet, the shape
// `lint-rgba-literals.mjs` and `lint-feature-imports.mjs` use.
// `scripts/hand-rolled-button-baseline.json` holds the count each file still
// carries. A file above its baseline fails, a file the baseline never listed
// fails, and a file the tree has already beaten fails with the number to paste
// back, so ground a sweep takes cannot be given away again.
//
// Counted: a rendered `<TouchableOpacity`, `<Pressable` or `<PressTarget`, which
// is the shape a hand-rolled button takes. Not the imports: a file can import one and render
// several, and it is the rendered controls the sweep replaces.
//
// Not counted: `src/shared/ui/`, where `Button` and the press primitives are
// built; and tests. Map controls are counted too, including the remaining
// pressable rows and chips, so new hand-rolled controls cannot enter unnoticed.
//
// Also refused, with no baseline: `Button`, `SegmentedButtons` or `IconButton`
// imported from `react-native-paper` anywhere under `src/`, `src/shared/ui/`
// included. The ratchet above sees only the press primitives, so a Paper
// control draws a second button style that no count reaches. Paper's
// `IconButton` also takes no label and sizes its target from the glyph, so it
// reaches a screen reader as "button" and nothing else, under the label and
// tap-target guards both.
//
// A press target that is not a button, a card or a row stays on `PressTarget`
// and says so: `// press-area: <why>` (or `{/* press-area: <why> */}`) in the
// comment directly above the tag. The reason is required and is for the next
// reader. A marked target is not counted, so a tree with no hand-rolled button
// holds an empty baseline, and a new unmarked press target is refused.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { treeView } from './lib/indexedSources.mjs';
import { settleRatchet } from './lib/baselineRatchet.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const flagValue = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : resolve(process.argv[i + 1]);
};

const ROOT = flagValue('--root', join(HERE, '..'));
const BASELINE_FILE = flagValue('--baseline', join(HERE, 'hand-rolled-button-baseline.json'));
const SRC = join(ROOT, 'src');
const WRITE = process.argv.includes('--write');

const EXEMPT = ['src/shared/ui/', 'src/__tests__/'];

/** A rendered press primitive, opening tag only. */
const RENDERED = /<(?:TouchableOpacity|Pressable|PressTarget)[\s/>]/g;

/**
 * Whether the comment directly above the tag opens with `press-area: <reason>`.
 * The comment is the run of `//` lines, or the `{/* ... *\/}` block, that ends
 * on the line above the tag; code between it and the tag breaks the link.
 */
function declaredPressArea(text, index) {
  const lines = text.slice(0, index).split('\n');
  lines.pop();
  const comment = [];
  let i = lines.length - 1;
  if (i >= 0 && /\*\/\}?\s*$/.test(lines[i])) {
    while (i >= 0) {
      comment.unshift(lines[i]);
      if (/\/\*/.test(lines[i])) break;
      i -= 1;
    }
  } else {
    while (i >= 0 && /^\s*\/\//.test(lines[i])) {
      comment.unshift(lines[i]);
      i -= 1;
    }
  }
  return /press-area:\s*\S/.test(comment.join('\n'));
}

/** The count of rendered press targets in a file that carry no press-area reason. */
function unmarked(text) {
  let n = 0;
  for (const match of text.matchAll(RENDERED)) {
    if (!declaredPressArea(text, match.index)) n += 1;
  }
  return n;
}

const tree = treeView(ROOT, [relative(ROOT, SRC)]);

/** An import from Paper naming one of its buttons, aliased or not. */
const PAPER_IMPORT = /import\s*\{([^}]*)\}\s*from\s*['"]react-native-paper['"]/g;
const PAPER_BUTTONS = new Set(['Button', 'SegmentedButtons', 'IconButton']);

const paperButtons = [];
const counts = {};
for (const file of tree.files(
  SRC,
  (rel) => /\.tsx?$/.test(rel) && !rel.split('/').includes('node_modules')
)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (!rel.startsWith('src/__tests__/')) {
    for (const [, names] of tree.text(file).matchAll(PAPER_IMPORT)) {
      for (const name of names.split(',').map((n) => n.trim().split(/\s+as\s+/)[0])) {
        if (PAPER_BUTTONS.has(name)) paperButtons.push([rel, name]);
      }
    }
  }
  if (EXEMPT.some((prefix) => rel.startsWith(prefix))) continue;
  const hits = unmarked(tree.text(file));
  if (hits > 0) counts[rel] = hits;
}

const total = () => Object.values(counts).reduce((a, b) => a + b, 0);

if (WRITE) {
  writeFileSync(BASELINE_FILE, JSON.stringify(counts, null, 2) + '\n');
  console.log(
    `hand-rolled button baseline written: ${total()} across ${Object.keys(counts).length} files`
  );
  process.exit(0);
}

if (paperButtons.length > 0) {
  console.error('Paper draws a second button style. Use Button, IconButton or ToggleButton from');
  console.error('src/shared/ui, one ToggleButton per option in place of SegmentedButtons.\n');
  for (const [file, name] of paperButtons) {
    console.error(`  ${file}  imports ${name} from react-native-paper`);
  }
  process.exit(1);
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
    `hand-rolled button guard: ${total()} across ${Object.keys(counts).length} files, all at baseline.`
  );
  process.exit(0);
}

if (over.length > 0) {
  console.error('A hand-rolled button above the baseline. Use Button or ToggleButton from');
  console.error('src/shared/ui, or lower another file to pay for it.\n');
  for (const [file, n, allowed] of over) {
    console.error(`  ${file}  ${n}, baseline ${allowed}`);
  }
}
process.exit(
  settleRatchet({
    over,
    under,
    line: ([file, n, allowed]) => `  ${file}  ${n}, baseline ${allowed}`,
    writeCommand: 'npm run lint:hand-rolled-buttons -- --write',
  })
);
