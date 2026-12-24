#!/usr/bin/env node
// Every Connect write is either undoable or confirmed.
//
// `web/connect/methods.json` marks each method that changes the phone with
// `"write": true`. `WRITE_POLICY` in `web/connect/routesEdits.ts` gives each one
// an `undo` or a `confirm` and the reason. A write missing from the table, or
// left in it after the method went, fails here.
//
// A method marked `confirm` must also be asked for. A file under `web/connect` that names one as
// a string and holds no `ConfirmDialog` or `UnlinkDialog` fails, unless `CONFIRMED_ELSEWHERE`
// names the file and says where the athlete is asked. A file there that no longer names a
// confirm method fails too, so the list cannot outlive the send.
//
// Usage: node scripts/check-connect-write-policy.mjs [--root <repo>]

import { resolve } from 'node:path';

import { indexedSources, trackedText } from './lib/indexedSources.mjs';

// Files that name a confirm method and ask nowhere inside themselves: each builds the write or
// sends it on after the component that holds the dialog has the answer.
const CONFIRMED_ELSEWHERE = new Map([
  [
    'web/connect/detectionSettings.ts',
    'builds the writes the detection pane sends after its dialog',
  ],
  ['web/connect/detectionLab.ts', 'builds the writes the lab page sends after its keep warning'],
  ['web/connect/calendarLines.ts', 'builds the removal the calendar lines dialog confirms'],
  ['web/connect/importFiles.ts', 'names the strength import method the import pane sends'],
  ['web/connect/StrengthImport.tsx', 'the athlete reads the parsed file and confirms in the pane'],
  ['web/connect/upload.ts', 'sends after the athlete has read the scan and chosen to continue'],
  ['web/connect/session.ts', 'sends after the Unlink dialog is confirmed'],
]);
const DIALOG = /\b(ConfirmDialog|UnlinkDialog)\b/;
// Where a method name is a string literal. The table, the schema and tests are not senders.
const NOT_SENDERS = /(^web\/connect\/(routesEdits|schema\.d)\.ts$)|(\.test\.tsx?$)|\/__tests__\//;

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

const confirmed = [...entries].filter((entry) => entry[2] === 'confirm').map((entry) => entry[1]);
const sources = indexedSources(root, ['web/connect']);
const naming = new Set();
for (const [file, bytes] of sources) {
  if (!/\.tsx?$/.test(file) || NOT_SENDERS.test(file)) continue;
  const text = bytes.toString('utf8');
  const sent = confirmed.filter((name) => text.includes(`'${name}'`));
  if (sent.length === 0) continue;
  naming.add(file);
  if (DIALOG.test(text) || CONFIRMED_ELSEWHERE.has(file)) continue;
  problems.push(
    `${file} sends ${sent.join(', ')} (confirm) with no ConfirmDialog in the same file`
  );
}
for (const file of CONFIRMED_ELSEWHERE.keys()) {
  if (!naming.has(file)) {
    problems.push(`${file} is on CONFIRMED_ELSEWHERE but names no confirm method`);
  }
}
if (start === -1) problems.push('WRITE_POLICY is missing from web/connect/routesEdits.ts');

if (problems.length > 0) {
  console.error(
    `check:connect-write-policy: ${problems.length} problem(s)\n  ${problems.join('\n  ')}`
  );
  process.exit(1);
}
console.log(`check:connect-write-policy: ${writes.length} writes, each with undo or confirm`);
