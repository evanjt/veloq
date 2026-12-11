#!/usr/bin/env node
// Writes the landing guard list as it would stand after the proposed changes, for
// `node scripts/run-guards.mjs --set landing --guards <file>`: the guards whose rule moves into
// ESLint are left out, and each multi-rule family runs as one process through
// guard-one-process.mjs. The prose, export-graph and engine-reach merges are not simulated.
//
// Usage: node measure/proposed-guards.mjs > /tmp/proposed-guards.json

import { execFileSync } from 'node:child_process';

const ESLINT = new Set([
  'lint:modal-owner',
  'lint:haptics-owner',
  'lint:notice-owner',
  'lint:switch-owner',
  'lint:sharing-owner',
  'lint:external-link-owner',
  'lint:window-dimensions',
  'lint:test-timezone',
  'lint:dialog-owner',
  'lint:paper-spinner',
  'lint:bare-spinner',
  'lint:bare-refresh-control',
  'lint:one-text-field',
  'lint:style-font-style',
]);
const FAMILIES = {
  'scripts/lint-style-literals.mjs': ['--class', 'font-style'],
  'scripts/lint-source-rules.mjs': ['--rule', 'paper-spinner,bare-spinner,bare-refresh-control,one-text-field'],
};

const all = JSON.parse(
  execFileSync('node', ['scripts/run-guards.mjs', '--set', 'landing', '--json'], { encoding: 'utf8' })
);
const out = [];
const seen = new Set();
for (const g of all) {
  if (ESLINT.has(g.name)) continue;
  const family = FAMILIES[g.cmd[1]];
  if (!family) {
    out.push(g);
    continue;
  }
  if (seen.has(g.cmd[1])) continue;
  seen.add(g.cmd[1]);
  out.push({
    name: `merged:${g.cmd[1]}`,
    kind: g.kind,
    bound: 300,
    cmd: ['node', 'measure/guard-one-process.mjs', g.cmd[1], family[0], '--together', '--skip', family[1]],
    catches: `every rule of ${g.cmd[1]} in one pass`,
  });
}
console.log(JSON.stringify(out, null, 1));
console.error(`${all.length} landing guards now, ${out.length} proposed`);
