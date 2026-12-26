#!/usr/bin/env node
// Two judgements over the one import graph of the tracked tree: a module nothing
// reaches (`lint:reachability`) and an export, barrel line or star line nothing
// reaches (`lint:unused-exports`). They used to be two guards, each reading the
// tree and resolving the same specifiers in its own process, so every landing
// paid for the graph twice. This reads the tree once and hands the same bytes to
// both rules in `lib/importGraph/`.
//
// Usage: node scripts/lint-import-graph.mjs [--root DIR] [--rule NAME ...] [--list] [--allow PATH ...]
//   --rule   run only the named rule, `lint:reachability` or `reachability`
//   --list   print the rules and what each catches
//   --allow  add a module the reachability rule must not flag, for a test; the
//            rule refuses an entry that is missing or reachable

import { refuseEmptyListing } from './lib/indexedSources.mjs';
import { readGraph } from './lib/importGraph/resolve.mjs';
import * as reachability from './lib/importGraph/reachability.mjs';
import * as unusedExports from './lib/importGraph/unusedExports.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const RULES = [reachability, unusedExports];

const args = process.argv.slice(2);
const flag = (name) => args.indexOf(name);
const root = guardRoot(import.meta.url);

const values = (name) => args.flatMap((arg, i) => (arg === name ? [args[i + 1]] : []));
const wanted = values('--rule');

if (flag('--list') !== -1) {
  for (const rule of RULES) console.log(`${rule.name}  ${rule.catches}`);
  process.exit(0);
}

const matches = (rule, want) => rule.name === want || rule.name === `lint:${want}`;
const selected =
  wanted.length === 0 ? RULES : RULES.filter((r) => wanted.some((w) => matches(r, w)));
if (selected.length === 0 || selected.length < new Set(wanted).size) {
  console.error(
    `Unknown rule in ${wanted.join(', ')}. Known: ${RULES.map((r) => r.name).join(', ')}`
  );
  process.exit(2);
}

// The allowlist describes this repository. A `--root` fixture is another tree, so
// the rules judge only the entries passed for it.
// A finished module waits here for the screen that will draw it. The rule refuses an entry once
// something imports the module, so the entry cannot outlive its wait.
const OWNED_ELSEWHERE = new Map([]);
const allow = new Map([
  ...(process.argv.includes('--root') ? [] : OWNED_ELSEWHERE),
  ...values('--allow').map((path) => [path, 'passed on the command line']),
]);

const sources = readGraph(root);
refuseEmptyListing(sources, 'Import graph guard');

const single = selected.length === 1;
let failed = false;
for (const rule of selected) {
  let result;
  try {
    result = rule.check({ root, sources, allow, fixture: process.argv.includes('--root') });
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  for (const line of result.notes) console.log(line);
  if (result.failures.length === 0) {
    for (const line of result.ok) console.log(line);
    continue;
  }
  failed = true;
  if (!single) console.error(`${rule.name}  ${rule.catches}`);
  for (const line of result.failures) console.error(line);
  for (const line of result.fix) console.error(line);
  console.error('');
}

if (failed) process.exit(1);
if (!single)
  console.log(`Import graph guard: ${selected.length} rules over one read of the tracked tree.`);
