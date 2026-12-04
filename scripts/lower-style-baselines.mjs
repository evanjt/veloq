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
// The classes share one baseline file and each writes only its own keys, so
// each runs at once on a copy of its own, and the keys it lowered are taken
// from that copy into one write. Each key lowered prints
// `<baseline file>\t<key>` on stdout, which is what the lander stages and
// names in its commit.
//
// Usage: node scripts/lower-style-baselines.mjs [--root <dir>] [--baseline <file>]

import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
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
const scratch = mkdtempSync(join(tmpdir(), 'lower-style-baselines-'));

/** The ratchet file a class is held in: its own when it names one, else the shared file. */
const fileOf = (cls) =>
  OVERRIDE ?? resolve(join(HERE, cls.baseline ?? 'style-literal-baseline.json'));

/** The keys one class lowered, read back from its own copy of its baseline. */
function lowerOne(cls) {
  const file = fileOf(cls);
  const copy = join(scratch, `${cls.name}.json`);
  writeFileSync(copy, readFileSync(file));
  const args = [join(HERE, 'lint-style-literals.mjs'), '--class', cls.name, ...rootArgs];
  return new Promise((done) => {
    execFile('node', [...args, '--baseline', copy, '--lower'], (error, stdout) => {
      // Above its baseline: the gate that runs next names it.
      if (error) return done({ file, lowered: {} });
      const lowered = JSON.parse(readFileSync(copy, 'utf8'));
      const keys = stdout.split('\n').flatMap((line) => /^lowered (\S+)$/.exec(line)?.[1] ?? []);
      done({ file, lowered: Object.fromEntries(keys.map((key) => [key, lowered[key]])) });
    });
  });
}

async function main() {
  const classes = STYLE_CLASSES.filter((c) => c.guard?.startsWith('lint:style-'));
  const queue = [...classes];
  /** The lowered entries, by the ratchet file they are written to. */
  const found = new Map();
  const limit = Math.max(2, Math.floor(availableParallelism() / 2));
  await Promise.all(
    Array.from({ length: Math.min(limit, queue.length) }, async () => {
      while (queue.length > 0) {
        const { file, lowered } = await lowerOne(queue.shift());
        if (Object.keys(lowered).length > 0) {
          found.set(file, { ...found.get(file), ...lowered });
        }
      }
    })
  );
  rmSync(scratch, { recursive: true, force: true });
  for (const [file, lowered] of found) {
    const next = { ...JSON.parse(readFileSync(file, 'utf8')), ...lowered };
    const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(file, JSON.stringify(sorted, null, 2) + '\n');
    for (const key of Object.keys(lowered).sort((a, b) => a.localeCompare(b))) {
      console.log(`${file}\t${key}`);
    }
  }
}

main();
