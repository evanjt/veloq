#!/usr/bin/env node
// Rules about how the source is written, each held once here rather than as a
// Jest case reading a file. Each rule names what it catches and the pathspec
// it judges. One guard, `lint:source-rules`, reads the union of the pathspecs
// once, decodes each file once, parses each TypeScript file at most once per
// script kind, and runs every rule over its own slice of that read. A failing
// rule is printed under its own name with what it catches.
//
// Every rule reads the index, not the disk, for the reason
// `lib/indexedSources.mjs` gives. A rule that names particular files fails when
// one of them is gone, so a rename cannot leave it checking nothing.
//
// Usage: node scripts/lint-source-rules.mjs [--root DIR] [--rule NAME ...] [--list] [--reads]
//   --rule   run only the named rules, `lint:counted-translation` or `counted-translation`
//   --list   print the rules and what each catches
//   --reads  print how many times the index was read and how many files were parsed twice

import { indexedSources } from './lib/indexedSources.mjs';
import { RULES } from './lib/sourceRules/index.mjs';
import { parses } from './lib/sourceRules/shared.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const args = process.argv.slice(2);

const root = guardRoot(import.meta.url);

const selectedNames = [];
args.forEach((arg, i) => {
  if (arg === '--rule') selectedNames.push(args[i + 1]);
});
const ruleName = (key) => `lint:${key}`;
const keyOf = (name) => (name.startsWith('lint:') ? name.slice('lint:'.length) : name);
if (args.includes('--list')) {
  for (const [key, rule] of Object.entries(RULES)) console.log(`${ruleName(key)}  ${rule.catches}`);
  process.exit(0);
}
const unknown = selectedNames.filter((name) => !Object.hasOwn(RULES, keyOf(name)));
if (unknown.length > 0) {
  console.error(
    `lint-source-rules: no rule ${unknown.join(', ')}. --rule is one of ${Object.keys(RULES).join(', ')}`
  );
  process.exit(2);
}
const selected = Object.entries(RULES).filter(
  ([key]) => selectedNames.length === 0 || selectedNames.some((name) => keyOf(name) === key)
);
const within = (file, spec) => file === spec || file.startsWith(`${spec}/`);
const union = [...new Set(selected.flatMap(([, rule]) => rule.pathspec))];
const reads = { index: 0 };
reads.index += 1;
const everything = new Map(
  [...indexedSources(root, union)].map(([file, bytes]) => [file, bytes.toString('utf8')])
);
let failed = 0;
for (const [key, rule] of selected) {
  const sources = new Map(
    [...everything].filter(([file]) => rule.pathspec.some((spec) => within(file, spec)))
  );
  if (sources.size === 0) {
    failed += 1;
    console.error(`${ruleName(key)}  ${rule.catches}`);
    console.error(`  read nothing, so nothing was checked.\n`);
    continue;
  }
  const failures = rule.check(sources);
  if (failures.length > 0) {
    failed += 1;
    console.error(`${ruleName(key)}  ${rule.catches}`);
    console.error(`${failures.length} to fix. Instead, ${rule.fix}.\n`);
    for (const f of failures) console.error(`  ${f}`);
    console.error('');
  }
}
if (args.includes('--reads')) {
  console.log(`index reads: ${reads.index}`);
  console.log(
    `parses: ${parses.performed} of ${parses.requested} requested, files parsed more than once: ${parses.repeated}`
  );
}
if (failed > 0) process.exit(1);
console.log(`Source rules: ${selected.length} rules hold over one read of the tracked tree.`);
