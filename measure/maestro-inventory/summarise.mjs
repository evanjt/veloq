#!/usr/bin/env node
// Summarise a JUnit report from run-all.sh against inventory.json: flows, time
// and failures per tier, and the time of a named set of flows.
//
//   node measure/maestro-inventory/summarise.mjs REPORT.xml [flow,flow,...]
import fs from 'node:fs';
import path from 'node:path';
const here = path.dirname(new URL(import.meta.url).pathname);
const inv = JSON.parse(fs.readFileSync(path.join(here, 'inventory.json'), 'utf8'));
const xml = fs.readFileSync(process.argv[2], 'utf8');
const rows = [...xml.matchAll(/<testcase id="([^"]*)" name="[^"]*" classname="[^"]*" time="([^"]*)"(?: status="([A-Z]+)")?/g)].map(
  (m) => ({ id: m[1], seconds: +m[2], failed: m[3] === 'ERROR' || m[3] === 'FAILURE' })
);
const tierOf = (id) => {
  const f = inv.find((x) => x.name === `${id}.yaml`);
  return f?.tags.find((t) => /^tier\d$/.test(t)) ?? 'untagged';
};
const by = {};
for (const r of rows) {
  const k = tierOf(r.id);
  by[k] ??= { flows: 0, seconds: 0, failed: [] };
  by[k].flows++;
  by[k].seconds += r.seconds;
  if (r.failed) by[k].failed.push(r.id);
}
const total = rows.reduce((a, r) => a + r.seconds, 0);
for (const [k, v] of Object.entries(by).sort()) {
  console.log(`${k}\t${v.flows} flows\t${(v.seconds / 60).toFixed(1)} min\t${v.failed.length} failed\t${v.failed.join(' ')}`);
}
console.log(`all\t${rows.length} flows\t${(total / 60).toFixed(1)} min\t${rows.filter((r) => r.failed).length} failed`);
if (process.argv[3]) {
  const set = process.argv[3].split(',');
  const picked = rows.filter((r) => set.includes(r.id));
  const missing = set.filter((s) => !rows.some((r) => r.id === s));
  const secs = picked.reduce((a, r) => a + r.seconds, 0);
  console.log(`set\t${picked.length} flows\t${(secs / 60).toFixed(1)} min\tmissing: ${missing.join(' ') || 'none'}`);
  for (const r of picked) console.log(`\t${r.id}\t${r.seconds}s${r.failed ? '\tFAILED' : ''}`);
}
