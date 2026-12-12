#!/usr/bin/env node
// Write every style baseline the tree has beaten down to what the tree holds.
//
// A style ratchet fails a tree below its baseline as well as above it, so the
// ground a sweep takes is written down. At a landing that made every merge
// that improved the tree fail until someone ran `--write` by hand, and with
// several sweeps landing together nearly every candidate beat one. So
// `land-branch.sh` runs this on each candidate before its gates and commits
// what it wrote. A count above its baseline is left for the gate to refuse.
//
// One run of `lint-style-literals.mjs --lower` judges every class over one parse of `src` and writes
// the keys it lowered into their ratchet files. Each key lowered prints
// `<baseline file>\t<key>` on stdout, which is what the lander stages and
// names in its commit.
//
// Usage: node scripts/lower-style-baselines.mjs [--root <dir>] [--baseline <file>]

import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { STYLE_CLASSES } from './lib/styleValues.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const flag = (name) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};

const OVERRIDE = flag('--baseline') ? resolve(flag('--baseline')) : undefined;
const rootArgs = flag('--root') ? ['--root', resolve(flag('--root'))] : [];

/** The ratchet file a class is held in: its own when it names one, else the shared file. */
const fileOf = (cls) =>
  OVERRIDE ?? resolve(join(HERE, 'baselines', cls.baseline ?? 'style-literal-baseline.json'));

/** The class a baseline key belongs to; the off-scale weight key is the weight class's. */
const classOfKey = (key) =>
  STYLE_CLASSES.find((c) => c.name === (key === 'font-weight-off-scale' ? 'font-weight' : key));

function lowerAll() {
  const args = [join(HERE, 'lint-style-literals.mjs'), ...rootArgs];
  if (OVERRIDE) args.push('--baseline', OVERRIDE);
  let stdout;
  try {
    stdout = execFileSync('node', [...args, '--lower'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch (error) {
    // A class above its baseline exits 1 after the others have lowered: the gate that runs next
    // names it.
    stdout = error.stdout ?? '';
  }
  const keys = stdout.split('\n').flatMap((line) => /^lowered (\S+)$/.exec(line)?.[1] ?? []);
  for (const key of keys.sort((a, b) => a.localeCompare(b))) {
    console.log(`${fileOf(classOfKey(key))}\t${key}`);
  }
}

lowerAll();
