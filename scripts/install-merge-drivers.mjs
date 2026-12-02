#!/usr/bin/env node
// Name the merge drivers `.gitattributes` points at.
//
// An attribute says which driver merges a file, and the driver's command lives
// in git config, which no clone carries. Unnamed, git falls back to its own
// text merge without a word. `prepare` runs this, and so does `land-branch.sh`
// before it merges, since config set here is shared by every worktree of the
// repository. It is re-runnable and writes the same values each time.
//
// ratchet-baseline: the style baseline holds a ceiling per file, and a sweep
// only ever lowers one, so two sweeps that touched it merge by the lower count
// per key (`merge-ratchet-baseline.mjs`).
//
// locale-json: two builds that add different keys to one locale object merge
// to the union (`merge-locale-json.mjs`). A key both sides changed differently
// stays a conflict.
//
// regenerated: a file whose right content is its generator's output over the
// merged tree (the link method table, the page schema, the bindings). Two
// branches that each add a method change the same lines of all three, and a
// text merge of them is a conflict nobody can resolve better than the
// generator can. The driver keeps this side's text and reports success, and the
// landing runs `regenerate-link-files.mjs` over the merged tree afterwards.

import { execFileSync } from 'node:child_process';
import { gitFreeEnv } from './lib/indexedSources.mjs';

// Git runs a driver from the root of the tree being merged, so a path relative
// to the root makes each tree run its own copy. An absolute path ran whichever
// checkout last ran `prepare`.
const DRIVERS = {
  'ratchet-baseline': {
    name: 'a ratchet baseline, merged by the lower count per key',
    driver: `node scripts/merge-ratchet-baseline.mjs %O %A %B`,
  },
  'locale-json': {
    name: "a locale file, merged by the union of both sides' keys",
    driver: 'node scripts/merge-locale-json.mjs %O %A %B',
  },
};

DRIVERS.regenerated = {
  name: 'a generated file, kept as this side has it and regenerated after the merge',
  driver: 'true',
};

const git = (args) =>
  execFileSync('git', args, { env: gitFreeEnv(), stdio: ['ignore', 'pipe', 'pipe'] });

try {
  git(['rev-parse', '--git-dir']);
} catch {
  // Not inside a repository, as when the package is installed from a tarball.
  process.exit(0);
}
for (const [id, { name, driver }] of Object.entries(DRIVERS)) {
  git(['config', `merge.${id}.name`, name]);
  git(['config', `merge.${id}.driver`, driver]);
}
