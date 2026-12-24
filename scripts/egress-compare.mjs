// Usage: node scripts/egress-compare.mjs <stage>=<tcpdump listing> ...
// Exits 1 and names each host a stage asked for that scripts/baselines/egress-hosts.json does not allow,
// and each stage that must show its own hosts and did not, or a capture with no lookup at all.
import fs from 'node:fs';
import { compareEgress, missingEgress, namesFromTcpdump } from './lib/egress.mjs';

const allowed = JSON.parse(
  fs.readFileSync(new URL('./baselines/egress-hosts.json', import.meta.url), 'utf8')
);
const observed = {};
for (const arg of process.argv.slice(2)) {
  const [stage, file] = arg.split('=');
  observed[stage] = namesFromTcpdump(fs.readFileSync(file, 'utf8'));
}
const found = compareEgress(observed, allowed);
for (const { stage, name } of found) console.error(`egress: ${stage} asked for ${name}`);
const missing = missingEgress(observed, allowed);
for (const { stage, reason } of missing) console.error(`egress: ${stage}: ${reason}`);
if (found.length > 0 || missing.length > 0) process.exit(1);
console.log(`egress: ${Object.values(observed).flat().length} names, all listed`);
