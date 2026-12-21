#!/usr/bin/env node
// A gitlink (mode 160000) is a nested repository committed as one pointer. The only one this
// repository has is the tracematch submodule, declared in `.gitmodules`. Any other gitlink in the
// index is a directory some command left inside the checkout and a `git add -A` then staged: the
// scratch worktree of a replay run, for one. Git commits it as a pointer that resolves nowhere on
// another machine, and every gate reads it as a clean tree.
//
// Checked: every gitlink the index holds, at the path it names. Allowed: a path `.gitmodules`
// declares as a submodule. Refused: any other, named with its path.
//
// Usage: node scripts/check-staged-gitlinks.mjs [--root DIR]

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { gitFreeEnv, refuseEmptyListing } from './lib/indexedSources.mjs';

const rootFlag = process.argv.indexOf('--root');
const root = rootFlag === -1 ? process.cwd() : process.argv[rootFlag + 1];

const GITLINK = '160000';

// `ls-files -s` names each path with the mode and object the index holds for it.
const listing = spawnSync('git', ['ls-files', '-s', '-z'], {
  cwd: root,
  env: gitFreeEnv(),
  encoding: 'utf8',
  maxBuffer: 256 * 1024 * 1024,
});
if (listing.status !== 0) {
  console.error(`Staged gitlink guard: git ls-files failed in ${root}.`);
  console.error(listing.stderr.trim());
  process.exit(1);
}

const entries = listing.stdout.split('\0').filter((entry) => entry !== '');
const gitlinks = [];
for (const entry of entries) {
  const tab = entry.indexOf('\t');
  const mode = entry.slice(0, tab).split(' ')[0];
  if (mode === GITLINK) gitlinks.push(entry.slice(tab + 1));
}
refuseEmptyListing(new Set(entries), 'Staged gitlink guard');

// The submodule paths `.gitmodules` declares, one `submodule.<name>.path <path>` line each. A
// repository without the file declares none.
const declared = new Set();
if (existsSync(join(root, '.gitmodules'))) {
  const config = spawnSync(
    'git',
    ['config', '--file', '.gitmodules', '--get-regexp', '^submodule\\..+\\.path$'],
    { cwd: root, env: gitFreeEnv(), encoding: 'utf8' }
  );
  for (const line of config.stdout.split('\n')) {
    const space = line.indexOf(' ');
    if (space !== -1) declared.add(line.slice(space + 1));
  }
}

const refused = gitlinks.filter((path) => !declared.has(path));

if (refused.length > 0) {
  console.error(
    `${refused.length} gitlink(s) staged at a path that is not a submodule declared in .gitmodules:`
  );
  console.error('');
  for (const path of refused) console.error(`  ${path}`);
  console.error('');
  console.error('Git commits a gitlink as a pointer to a nested repository, which no other');
  console.error('checkout has. A directory a tool made inside the checkout was staged with it.');
  console.error('Unstage each one and keep it out of the checkout:');
  console.error('  git rm --cached -r <path>');
  process.exit(1);
}
