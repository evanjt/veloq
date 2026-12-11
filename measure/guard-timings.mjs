#!/usr/bin/env node
// Times every guard of a set alone, one after another, and writes one JSON row per guard:
// its name, kind, path scope, wall time and exit code. Reads the list from the runner's own
// --json output, so it times what the gate runs.
//
// Usage: node measure/guard-timings.mjs [--set landing] [--out file.json]

import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const set = argv.includes('--set') ? argv[argv.indexOf('--set') + 1] : 'landing';
const out = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : `/tmp/guard-timings-${set}.json`;

const guards = JSON.parse(
  execFileSync('node', ['scripts/run-guards.mjs', '--set', set, '--json'], { encoding: 'utf8' })
);

const rows = [];
for (const g of guards) {
  const [bin, ...args] = g.cmd;
  const started = process.hrtime.bigint();
  const r = spawnSync(bin, args, {
    encoding: 'utf8',
    env: { ...process.env, VELOQ_GUARD_SET: set },
    timeout: (g.bound ?? 120) * 1000,
    maxBuffer: 64 * 1024 * 1024,
  });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  const tail = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').slice(-3).join(' | ');
  rows.push({
    name: g.name,
    kind: g.kind,
    paths: g.paths ?? null,
    cmd: g.cmd.join(' '),
    ms: Math.round(ms),
    code: r.status,
    tail: r.status === 0 ? '' : tail.slice(0, 300),
  });
  process.stderr.write(`${String(Math.round(ms)).padStart(7)} ms  ${r.status}  ${g.name}\n`);
}
writeFileSync(out, JSON.stringify(rows, null, 1));
const total = rows.reduce((s, r) => s + r.ms, 0);
console.log(`${rows.length} guards, ${(total / 1000).toFixed(1)} s serial, written to ${out}`);
