#!/usr/bin/env node
// Write every per-file ratchet baseline down to what the tree now holds.
//
// A landing that beats a recorded count passes, and this lowers the record over the batch so the
// next build that returns to the old count is refused. Each guard that imports the ratchet
// library takes `--lower`, which writes a beaten count down, drops a row the tree no longer holds
// and never raises a count. The Maestro id guard and the engine reach lists drop their stale rows
// the same way. The style literal baselines are `lower-style-baselines.mjs`.
//
// Each file written prints `<file>\t<label>` on stdout, which is what the lander stages and
// names in its commit.
//
// Usage: node scripts/lower-ratchet-baselines.mjs

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** The guards that judge a baseline through the ratchet library. */
export function ratchetGuards(dir = HERE) {
  return readdirSync(dir)
    .filter((name) => /^lint-.*\.mjs$/.test(name))
    .filter((name) => readFileSync(join(dir, name), 'utf8').includes('lib/baselineRatchet.mjs'))
    .sort();
}

function lowerAll() {
  const runs = [
    ...ratchetGuards().map((name) => [process.execPath, [join(HERE, name), '--lower']]),
    [
      process.execPath,
      [
        join(HERE, '..', 'node_modules/tsx/dist/cli.mjs'),
        join(HERE, 'ffi-usage-report.ts'),
        '--lower',
      ],
    ],
  ];
  let failed = false;
  for (const [command, args] of runs) {
    const run = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (run.status !== 0) {
      failed = true;
      process.stderr.write(
        `lower-ratchet-baselines: ${args.at(-2) ?? args[0]} failed\n${run.stderr}`
      );
      continue;
    }
    process.stdout.write(run.stdout);
  }
  return failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(lowerAll());
