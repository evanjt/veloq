// Prints the lane table from the `<lane>.time` files in LOGS_DIR and judges it against
// config/suite-budget.json. Usage: node scripts/gate-lane-summary.mjs [--mode gate|canary] LOGS_DIR
// START_LOAD LANE... Exits 1 when the run is over its wall ceiling and started under the load
// ceiling, 2 when the arguments are unusable, and 0 otherwise, including a run not judged.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatTable, judge, parseLaneTime } from './lib/suiteBudget.mjs';

const args = process.argv.slice(2);
let mode = 'canary';
if (args[0] === '--mode') {
  mode = args[1];
  args.splice(0, 2);
}
const [dir, load, ...names] = args;
const startLoad = Number(load);
if (
  !['gate', 'canary'].includes(mode) ||
  !dir ||
  !Number.isFinite(startLoad) ||
  names.length === 0
) {
  console.error('usage: gate-lane-summary.mjs [--mode gate|canary] LOGS_DIR START_LOAD LANE...');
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
const result = judge({ lanes, missing, startLoad, budget, mode });
console.log(formatTable({ lanes, startLoad, result }));
if (result.verdict === 'over') process.exit(1);
