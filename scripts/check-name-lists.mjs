#!/usr/bin/env node
// A name written in two languages, or in a native file and the TypeScript or config that must
// agree with it, is held by two lists that have to match. This reads each pair out of the
// sources and names every name one side has and the other lacks.
//
// Usage: node scripts/check-name-lists.mjs [--root <repo>] [--filter <text in a set's name>]

import { guardRoot, flag } from './lib/guardArgs.mjs';
import { nameListFailures, nameListSets } from './lib/nameLists.mjs';

const root = guardRoot(import.meta.url);
const filter = flag('--filter');
const sets = nameListSets(root).filter((set) => filter === undefined || set.agree.includes(filter));
if (sets.length === 0) {
  console.error('Name lists: no set matches the filter.');
  process.exit(2);
}

const failures = nameListFailures(sets);
if (failures.length > 0) {
  console.error(`Name lists disagree (${failures.length}):`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(`Name lists: ${sets.length} sets agree.`);
