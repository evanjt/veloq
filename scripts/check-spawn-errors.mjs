#!/usr/bin/env node
// A spawn that cannot start answers a null status with the reason in `error`, and
// `stdio: 'inherit'` prints nothing because there was no child to inherit anything.
// `process.exit(status ?? 1)` then ends the run with a bare 1 and no account of itself.
//
// Checked: the scripts an operator waits behind a lock for, listed below. Each `spawnSync(`
// is followed by a check of its `.error`, and the script names the command it could not run
// and prints the error's message.
//
// The scripts are read as the tree records them, so a file another session has open in the
// shared checkout is not judged.
//
// Usage: node scripts/check-spawn-errors.mjs [--root DIR]

import { trackedText } from './lib/indexedSources.mjs';

const WAITED_ON = ['scripts/bundle-android.mjs', 'scripts/cold-start-scaling-harness.mjs'];

const rootFlag = process.argv.indexOf('--root');
const root = rootFlag === -1 ? process.cwd() : process.argv[rootFlag + 1];

const failures = [];
for (const script of WAITED_ON) {
  const source = trackedText(root, script);
  if (source === undefined) {
    failures.push(`${script} cannot be read.`);
    continue;
  }
  const spawns = (source.match(/spawnSync\(/g) ?? []).length;
  const checked = (source.match(/\.error\) \{/g) ?? []).length;
  if (spawns === 0) {
    failures.push(`${script} has no spawnSync call, so this guard lists it for nothing.`);
  } else if (checked !== spawns) {
    failures.push(`${script} has ${spawns} spawnSync calls and ${checked} checks of .error.`);
  }
  if (!/could not run \$\{?/.test(source) || !source.includes('.error.message')) {
    failures.push(`${script} does not name the command it could not run and the error message.`);
  }
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
