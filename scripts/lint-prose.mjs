#!/usr/bin/env node
// Six checks over the prose and comments of the tracked tree: Australian
// spelling, em dashes, JSDoc tags, comment line references, tracker ids in
// comments and the service name. Each used to be its own guard and each listed
// and read the whole index again, which was ten seconds of every landing spent
// reading one tree six times. This reads it once and hands the same bytes to
// every rule in `lib/prose/`.
//
// Usage: node scripts/lint-prose.mjs [--root DIR] [--rule NAME ...] [--list] [--reads]
//   --rule   run only the named rules, `lint:em-dashes` or `em-dashes`
//   --list   print the rules and what each catches
//   --reads  print how many times the index and the submodule's index were read

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { gitFreeEnv, indexedSources, refuseEmptyListing } from './lib/indexedSources.mjs';
import { rule as auSpelling } from './lib/prose/auSpelling.mjs';
import { rule as auditIds } from './lib/prose/auditIds.mjs';
import { rule as commentLineRefs } from './lib/prose/commentLineRefs.mjs';
import { rule as emDashes } from './lib/prose/emDashes.mjs';
import { rule as jsdocTags } from './lib/prose/jsdocTags.mjs';
import { rule as serviceName } from './lib/prose/serviceName.mjs';

const RULES = [emDashes, serviceName, jsdocTags, commentLineRefs, auSpelling, auditIds];

const TRACEMATCH = 'modules/veloqrs/rust/tracematch';

const args = process.argv.slice(2);
const flag = (name) => args.indexOf(name);
const rootAt = flag('--root');
const root = rootAt === -1 ? process.cwd() : args[rootAt + 1];

const wanted = [];
args.forEach((arg, i) => {
  if (arg === '--rule') wanted.push(args[i + 1]);
});

if (flag('--list') !== -1) {
  for (const rule of RULES) console.log(`${rule.name}  ${rule.catches}`);
  process.exit(0);
}

const selected =
  wanted.length === 0 ? RULES : RULES.filter((r) => wanted.some((w) => matches(r, w)));
if (selected.length === 0 || selected.length < new Set(wanted).size) {
  console.error(
    `Unknown rule in ${wanted.join(', ')}. Known: ${RULES.map((r) => r.name).join(', ')}`
  );
  process.exit(2);
}

function matches(rule, name) {
  return rule.name === name || rule.name === `lint:${name}`;
}

const reads = { tree: 0, submodule: 0 };
let treeCache = null;
let submoduleCache = null;
const decoded = new Map();

// The bytes come out of the index and not off the disk: this runs in the one
// checkout every worktree merges through, so a working copy here is whatever
// session has a file open rather than what anyone is committing.
function tree() {
  if (treeCache === null) {
    reads.tree += 1;
    treeCache = indexedSources(root);
    refuseEmptyListing(treeCache, selected.length === 1 ? selected[0].label : 'Prose guard');
  }
  return treeCache;
}

function pinned() {
  const out = execFileSync('git', ['ls-files', '-s', '--', TRACEMATCH], {
    cwd: root,
    env: gitFreeEnv(),
    stdio: ['ignore', 'pipe', 'ignore'],
  }).toString('utf8');
  return out.split('\n').some((line) => line.startsWith('160000 '));
}

const checkedOut = () => existsSync(join(root, TRACEMATCH, '.git'));

// The submodule has its own index, which the superproject holds only as a
// gitlink. An empty directory is a submodule nobody has initialised, as on a
// fresh clone, and there is nothing of ours to read in it. Keyed by its path in
// the veloq tree.
function submodule() {
  if (submoduleCache === null) {
    submoduleCache = new Map();
    if (checkedOut()) {
      reads.submodule += 1;
      for (const [file, bytes] of indexedSources(join(root, TRACEMATCH))) {
        submoduleCache.set(`${TRACEMATCH}/${file}`, bytes);
      }
    }
  }
  return submoduleCache;
}
submodule.pinned = pinned;
submodule.checkedOut = checkedOut;

// One decode per file however many rules read it.
function text(file, bytes) {
  let value = decoded.get(file);
  if (value === undefined) {
    value = bytes.toString('utf8');
    decoded.set(file, value);
  }
  return value;
}

const ctx = { root, tree, submodule, text };

const single = selected.length === 1;
let failed = false;
for (const rule of selected) {
  let result;
  try {
    result = rule.check(ctx);
  } catch (error) {
    console.error(`${rule.name}: ${error.message}`);
    process.exit(1);
  }
  if (result.failures.length === 0) {
    if (single) console.log(rule.ok);
    continue;
  }
  failed = true;
  if (!single) console.error(`${rule.name}  ${rule.catches}`);
  for (const line of result.headline) console.error(line);
  console.error('');
  for (const f of result.failures) console.error(`  ${f}`);
  if (!single) console.error('');
}

if (flag('--reads') !== -1) {
  console.log(`index reads: tree=${reads.tree} submodule=${reads.submodule}`);
}
if (failed) process.exit(1);
if (!single)
  console.log(`Prose guard: ${selected.length} rules over one read of the tracked tree.`);
