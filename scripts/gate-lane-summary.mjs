// Prints the lane table from the `<lane>.time` files in LOGS_DIR: each lane's wall and CPU seconds,
// the total, and the starting and peak one-minute load the run saw. The times are information and
// no wall time is judged. Usage: node scripts/gate-lane-summary.mjs [--peak-load N] LOGS_DIR
// START_LOAD LANE... Exits 2 when the arguments are unusable, and 0 otherwise.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
let peakLoad = 0;
if (args[0] === '--peak-load') {
  peakLoad = Number(args[1]);
  args.splice(0, 2);
}
const [dir, load, ...names] = args;
const startLoad = Number(load);
if (!dir || !Number.isFinite(startLoad) || !Number.isFinite(peakLoad) || names.length === 0) {
  console.error('usage: gate-lane-summary.mjs [--peak-load N] LOGS_DIR START_LOAD LANE...');
  process.exit(2);
}

/**
 * One lane's record: a line `wall_seconds cpu_seconds`, or null when the file is empty or
 * malformed.
 */
function parseLaneTime(text) {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== 2) return null;
  const [wall, cpu] = parts.map(Number);
  if (!Number.isFinite(wall) || !Number.isFinite(cpu) || wall < 0 || cpu < 0) return null;
  return { wall, cpu };
}

const lanes = [];
const missing = [];
for (const name of names) {
  const file = join(dir, `${name.replaceAll('/', '_')}.time`);
  const record = existsSync(file) ? parseLaneTime(readFileSync(file, 'utf8')) : null;
  if (record) lanes.push({ name, ...record });
  else missing.push(name);
}

const wall = Math.max(0, ...lanes.map((lane) => lane.wall));
const cpu = lanes.reduce((sum, lane) => sum + lane.cpu, 0);
const rows = lanes.map(
  (lane) => `  ${lane.name.padEnd(24)} wall ${lane.wall.toFixed(1)}s  cpu ${lane.cpu.toFixed(1)}s`
);
const notes = missing.map((name) => `  ${name}: no time recorded`);
console.log(
  [
    'gate: lane times',
    ...rows,
    ...notes,
    `  total wall ${wall.toFixed(1)}s, cpu ${cpu.toFixed(1)}s, start load ${startLoad.toFixed(1)}, peak load ${Math.max(startLoad, peakLoad).toFixed(1)}`,
  ].join('\n')
);
