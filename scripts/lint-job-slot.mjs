#!/usr/bin/env node
// A background job's one-run flag is claimed through `crate::threads::JobSlot`, whose drop
// releases it. A bare `RUNNING.store(false, ..)` as a worker's last line is skipped when the pass
// panics, so every later start answers busy until the process dies.
//
// Test code is exempt: a `tests` directory and a `tests.rs` file.

import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { treeSources } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const ROOT = guardRoot(import.meta.url);
const SRC = join(ROOT, 'modules/veloqrs/rust/veloqrs/src');
const FLAG_RELEASE =
  /\b(?:RUNNING|REENCODING|ACTIVE|LATCH|[A-Z0-9_]*IN_FLIGHT)\s*\.store\(\s*false\b/;

const isExempt = (rel) => /(^|\/)tests(\/|\.rs$)/.test(rel) || rel.endsWith('/threads.rs');

export const bareReleases = (rel, source) => {
  if (isExempt(rel)) return [];
  const found = [];
  source.split('\n').forEach((text, i) => {
    if (/^\s*\/\//.test(text)) return;
    if (FLAG_RELEASE.test(text.replace(/\/\/.*$/, ''))) found.push(i + 1);
  });
  return found;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const hits = [];
  for (const [rel, bytes] of treeSources(ROOT, [relative(ROOT, SRC)])) {
    if (!rel.endsWith('.rs')) continue;
    for (const line of bareReleases(rel, bytes.toString('utf8'))) hits.push(`${rel}:${line}`);
  }
  if (hits.length === 0) {
    console.log('Job slot guard: every one-run flag is released by a JobSlot drop.');
    process.exit(0);
  }
  console.error('A one-run flag released by a bare store(false) stays set when the pass panics.');
  console.error('Claim it with crate::threads::JobSlot and move the guard into the worker:\n');
  for (const hit of hits) console.error(`  ${hit}`);
  process.exit(1);
}
