// Usage: node scripts/egress-compare.mjs <stage>=<tcpdump listing> ...
// Exits 1 and names each host a stage asked for that scripts/baselines/egress-hosts.json does not allow.
import fs from 'node:fs';
import { compareEgress, namesFromTcpdump } from './lib/egress.mjs';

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
if (found.length > 0) process.exit(1);
console.log(`egress: ${Object.values(observed).flat().length} names, all listed`);
