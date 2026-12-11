#!/usr/bin/env node
// Runs every rule of one multi-rule guard script in a single node process, one import per rule,
// and prints the wall time beside the time the same rules take as separate processes. It
// measures what merging a family of guards into one pass saves on process start and module
// load alone; the rules themselves are unchanged.
//
// Usage: node measure/guard-one-process.mjs <script> <flag> [--together] [--skip rule,rule]
//   --together times only the single-process pass, for use as one guard in a --guards list.
//   e.g. node measure/guard-one-process.mjs scripts/lint-style-literals.mjs --class

import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [script, flag] = process.argv.slice(2);
const togetherOnly = process.argv.includes('--together');
const skipRules = new Set((process.argv[process.argv.indexOf('--skip') + 1] ?? '').split(',').filter(Boolean));
const guards = JSON.parse(
  execFileSync('node', ['scripts/run-guards.mjs', '--set', 'all', '--json'], { encoding: 'utf8' })
).filter((g) => g.cmd[1] === script);
// --skip names rules left out of the pass, such as those moved elsewhere.
const rules = guards
  .map((g) => g.cmd[g.cmd.indexOf(flag) + 1])
  .filter((rule) => !process.argv.includes('--skip') || !skipRules.has(rule));

let t = process.hrtime.bigint();
if (!togetherOnly) for (const rule of rules) spawnSync('node', [script, flag, rule], { stdio: 'ignore' });
const separate = Number(process.hrtime.bigint() - t) / 1e9;

const realExit = process.exit;
const realArgv = process.argv;
t = process.hrtime.bigint();
for (const [i, rule] of rules.entries()) {
  process.argv = [realArgv[0], resolve(script), flag, rule];
  process.exit = (code) => {
    throw Object.assign(new Error('exit'), { exitCode: code });
  };
  try {
    await import(`${pathToFileURL(resolve(script)).href}?rule=${i}`);
    // A script whose main is async finishes on its own promise: give it the turn.
    await new Promise((r) => setTimeout(r, 0));
  } catch (error) {
    if (!('exitCode' in error)) throw error;
  }
}
process.exit = realExit;
process.argv = realArgv;
const together = Number(process.hrtime.bigint() - t) / 1e9;
console.log(
  `${script}: ${rules.length} rules, ${separate.toFixed(1)} s as separate processes, ${together.toFixed(1)} s in one process`
);
