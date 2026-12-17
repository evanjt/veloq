#!/usr/bin/env node
// A `lint-` or `check-` script states a rule, and a rule nothing runs holds
// nothing. Each one under `scripts/` has to be named by a file that runs things:
// the guard runner, another script, a git hook, a workflow or action, or
// `package.json`. A mention in a comment, or in the script itself, is not a
// caller.
//
// Usage: node scripts/check-guard-wiring.mjs [--root <repo>]

import { indexedSources, refuseEmptyListing } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const root = guardRoot(import.meta.url);

const GUARD_SCRIPT = /^scripts\/((?:lint|check)-[^/]*\.(?:mjs|js|ts|sh))$/;
const COMMENT = /^\s*(#|\/\/|\/\*|\*)/;
// Data and prose beside the scripts run nothing.
const INERT = /\.(json|md|txt|tsv)$/;

const tracked = indexedSources(root, ['scripts', '.husky', '.github', 'package.json']);
refuseEmptyListing(tracked, 'Guard wiring check');

const callers = [...tracked]
  .filter(([path]) => path === 'package.json' || !INERT.test(path))
  .map(([path, bytes]) => [
    path,
    bytes
      .toString('utf8')
      .split('\n')
      .filter((line) => !COMMENT.test(line))
      .join('\n'),
  ]);

const orphans = [...tracked.keys()].filter((path) => {
  const name = GUARD_SCRIPT.exec(path)?.[1];
  if (!name) return false;
  const named = new RegExp(`(?<![\\w-])${name.replaceAll('.', '\\.')}(?![\\w-])`);
  return !callers.some(([caller, text]) => caller !== path && named.test(text));
});

if (orphans.length > 0) {
  console.error(
    'A guard script nothing runs. Register it in scripts/run-guards.mjs, call it from a hook, workflow or npm script, or delete it:\n'
  );
  for (const path of orphans) console.error(`  ${path}`);
  process.exit(1);
}

console.log('Guard wiring: every lint and check script has a caller.');
