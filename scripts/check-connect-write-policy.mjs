#!/usr/bin/env node
// Every Connect write is either undoable or confirmed.
//
// `web/connect/methods.json` marks each method that changes the phone with
// `"write": true`. `WRITE_POLICY` in `web/connect/routesEdits.ts` gives each one
// an `undo` or a `confirm` and the reason. A write missing from the table, or
// left in it after the method went, fails here.
//
// Usage: node scripts/check-connect-write-policy.mjs [--root <repo>]

import { resolve } from 'node:path';

import { trackedText } from './lib/indexedSources.mjs';

const rootIndex = process.argv.indexOf('--root');
const root = resolve(rootIndex === -1 ? process.cwd() : process.argv[rootIndex + 1]);

// Both files as the tree records them, so one another session has open here is not judged.
const methodsText = trackedText(root, 'web/connect/methods.json');
const source = trackedText(root, 'web/connect/routesEdits.ts');
if (methodsText === undefined || source === undefined) {
  console.error(
    'check:connect-write-policy: web/connect/methods.json or routesEdits.ts is not in the tree'
  );
  process.exit(1);
}
const methods = JSON.parse(methodsText);
const list = Array.isArray(methods) ? methods : methods.methods;
const writes = list.filter((method) => method.write === true).map((method) => method.name);

const start = source.indexOf('export const WRITE_POLICY');
const table = start === -1 ? '' : source.slice(start, source.indexOf('\n};', start));
const entries = [
  // Prettier wraps a long entry over several lines, so whitespace between its parts may be a newline.
  ...table.matchAll(
    /^ {2}'([^']+)': \{\s*safe: '(undo|confirm)',\s*reason:\s*'([^']+)',?\s*\},$/gm
  ),
];
const listed = new Map(entries.map((entry) => [entry[1], entry[3]]));

const problems = [
  ...writes
    .filter((name) => !listed.has(name))
    .map((name) => `${name} has no entry in WRITE_POLICY`),
  ...[...listed.keys()]
    .filter((name) => !writes.includes(name))
    .map((name) => `${name} is in WRITE_POLICY but is not a write method`),
];
if (start === -1) problems.push('WRITE_POLICY is missing from web/connect/routesEdits.ts');

if (problems.length > 0) {
  console.error(
    `check:connect-write-policy: ${problems.length} problem(s)\n  ${problems.join('\n  ')}`
  );
  process.exit(1);
}
console.log(`check:connect-write-policy: ${writes.length} writes, each with undo or confirm`);
