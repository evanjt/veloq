#!/usr/bin/env node
// React Native `Animated` reads no reduce-motion setting on iOS, and Android's
// Remove animations stops neither its springs nor `LayoutAnimation`. So a
// timing, spring or loop made straight on `Animated`, or a
// `LayoutAnimation.configureNext`, moves for an athlete who asked for no
// motion. `src/shared/ui/reduceMotion.tsx` owns the setting and carries the
// primitives that land at once when it is on, and a layout change is a
// Reanimated layout transition, which follows the setting. This guard refuses
// the direct calls everywhere else under `src`.
//
// Not counted: the primitives' own file, tests under `src/__tests__/`, and
// comments.

import { join, relative } from 'node:path';
import { treeView } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const ROOT = guardRoot(import.meta.url);
const SRC = join(ROOT, 'src');
const OWNER = 'src/shared/ui/reduceMotion.tsx';
const EXEMPT = ['src/__tests__/', OWNER, 'src/theme/motion.ts'];

/** A direct call that ignores the setting, allowing whitespace around the dot. */
const DIRECT =
  /\b(Animated\s*\.\s*(?:timing|spring|loop)|LayoutAnimation\s*\.\s*configureNext)\s*\(/g;

/**
 * An `entering` or `exiting` set straight on a view, or a preset spread
 * without the hook. With the setting on, Android can leave an entering view
 * at opacity 0, so both go through `useMotion`.
 */
const LAYOUT_PROP = /\b(?:entering|exiting)\s*=\s*\{|\.\.\.\s*motionPresets\b/g;

/** Blanks comments, keeping line breaks so a match still has its line. */
function withoutComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/.*$/gm, (_, lead) => lead);
}

const tree = treeView(ROOT, [relative(ROOT, SRC)]);

const found = [];
for (const file of tree.files(
  SRC,
  (rel) => /\.tsx?$/.test(rel) && !rel.split('/').includes('node_modules')
)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (EXEMPT.some((prefix) => rel.startsWith(prefix))) continue;
  const code = withoutComments(tree.text(file));
  for (const match of code.matchAll(DIRECT)) {
    const line = code.slice(0, match.index).split('\n').length;
    found.push(`${rel}:${line}  ${match[1].replace(/\s+/g, '')}`);
  }
  for (const match of code.matchAll(LAYOUT_PROP)) {
    const line = code.slice(0, match.index).split('\n').length;
    found.push(`${rel}:${line}  entering/exiting without useMotion`);
  }
}

if (found.length === 0) {
  console.log(
    'reduce-motion guard: no timing, spring, loop or layout animation outside the primitives.'
  );
  process.exit(0);
}

console.error(
  'Motion that ignores Reduce Motion. Use motionTiming, motionSpring or motionLoop from'
);
console.error(
  `${OWNER}, \`useMotion\` for every entering and exiting, and a Reanimated layout transition in place of LayoutAnimation:\n`
);
for (const entry of found) console.error(`  ${entry}`);
process.exit(1);
