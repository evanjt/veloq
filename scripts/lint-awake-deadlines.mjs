#!/usr/bin/env node
// A foreground deadline is measured on awake time, through `createAwakeClock` or `withAwakeDeadline`.
//
// Outside its background modes iOS suspends the app: no timer fires and the wall clock keeps
// going, so a deadline read as `Date.now() + SOME_MS` has run out by the time the first poll
// after a resume looks at it, and a healthy open, download or listing is reported as failed.
//
// A bound that really is wall-clock time (an animation grace, a retry not-before) says so with
// `// wall-clock: <reason>` on the same line, and the reason cannot be blank.

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { refuseEmptyListing, treeSources } from './lib/indexedSources.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const flag = (name) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};
const ROOT = resolve(flag('--root') ?? join(HERE, '..'));

const DEADLINE_READ = /\b\w*(?:deadline|until|expires?)\w*\s*(?:=|:)\s*Date\.now\(\)\s*\+/i;
const MARKER = /\/\/\s*wall-clock:\s*(\S.*)?$/;
const OWNERS = new Set(['src/shared/app/awakeClock.ts', 'src/shared/async/awakeDeadline.ts']);

const sources = treeSources(ROOT, ['src', 'modules/veloqrs/src']);
refuseEmptyListing(sources, 'awake deadline guard');

const found = [];
for (const [rel, bytes] of sources) {
  if (!/\.(ts|tsx)$/.test(rel) || OWNERS.has(rel) || rel.includes('__tests__/')) continue;
  bytes
    .toString('utf8')
    .split('\n')
    .forEach((text, i) => {
      if (!DEADLINE_READ.test(text)) return;
      if (MARKER.exec(text)?.[1]) return;
      found.push(`${rel}:${i + 1}  ${text.trim()}`);
    });
}

if (found.length > 0) {
  console.error(
    'lint-awake-deadlines: a deadline read off Date.now expires over an iOS suspension.'
  );
  console.error(
    'Measure it with createAwakeClock or withAwakeDeadline, or mark a wall-clock bound'
  );
  console.error('with `// wall-clock: <reason>`:');
  for (const line of found) console.error(`  ${line}`);
  process.exit(1);
}
