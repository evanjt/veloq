// Prints the canary's lane table from the `<lane>.time` files in LOGS_DIR and judges it against
// config/suite-budget.json. Usage: node scripts/gate-lane-summary.mjs LOGS_DIR START_LOAD LANE...
// Reports only: the exit status is 0 unless the arguments are unusable. Whether a run over budget
// fails the canary is not decided here.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatTable, judge, parseLaneTime } from './lib/suiteBudget.mjs';

const [dir, load, ...names] = process.argv.slice(2);
const startLoad = Number(load);
if (!dir || !Number.isFinite(startLoad) || names.length === 0) {
  console.error('usage: gate-lane-summary.mjs LOGS_DIR START_LOAD LANE...');
  process.exit(2);
}
const budget = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../config/suite-budget.json'), 'utf8')
);
const lanes = [];
const missing = [];
for (const name of names) {
  const file = join(dir, `${name.replaceAll('/', '_')}.time`);
  const record = existsSync(file) ? parseLaneTime(readFileSync(file, 'utf8')) : null;
  if (record) lanes.push({ name, ...record });
  else missing.push(name);
}
const result = judge({ lanes, missing, startLoad, budget });
console.log(formatTable({ lanes, startLoad, result }));
