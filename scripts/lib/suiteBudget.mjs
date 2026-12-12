// The suite budget: how long the canary's lanes may take, judged on the lane table the gate
// records. The figures sit in config/suite-budget.json. They are 10 minutes of wall clock and 45
// minutes of CPU summed over the lanes' process trees, and a run is judged only when it started at
// a one-minute load average under the ceiling, since a loaded machine inflates both. The canary
// runs `tsc -b`, the core Jest suites, the engine tests and `cargo audit`, so those are the lanes
// summed; the guards and the zone-wide Jest runs of CI are not part of it. The judgement is
// reported and never fails a lane.

/** Seconds from a shell `times` figure such as `1m2.500s`. */
export function parseShellTime(text) {
  const match = /^(\d+)m(\d+(?:\.\d+)?)s$/.exec(text.trim());
  if (!match) throw new Error(`not a shell time: ${text}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * One lane's record: a line `wall_seconds cpu_seconds`, or null when the file is empty or
 * malformed.
 */
export function parseLaneTime(text) {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== 2) return null;
  const [wall, cpu] = parts.map(Number);
  if (!Number.isFinite(wall) || !Number.isFinite(cpu) || wall < 0 || cpu < 0) return null;
  return { wall, cpu };
}

/**
 * The verdict on a lane table. `lanes` is `{ name, wall, cpu }` rows, `startLoad` the one-minute
 * load when the gate started. `missing` names lanes with no time record, which is a fault of the
 * gate and judged as such. CPU is judged before wall.
 */
export function judge({ lanes, missing = [], startLoad, budget }) {
  const wall = Math.max(0, ...lanes.map((lane) => lane.wall));
  const cpu = lanes.reduce((sum, lane) => sum + lane.cpu, 0);
  if (missing.length > 0) {
    return { verdict: 'missing', wall, cpu, reason: `no time recorded for ${missing.join(', ')}` };
  }
  if (startLoad >= budget.loadCeiling) {
    return {
      verdict: 'unjudged',
      wall,
      cpu,
      reason: `load ${startLoad.toFixed(1)} at the start is not under ${budget.loadCeiling}`,
    };
  }
  const over = [];
  if (cpu > budget.cpuSeconds) over.push(`CPU ${Math.round(cpu)}s over ${budget.cpuSeconds}s`);
  if (wall > budget.wallSeconds) over.push(`wall ${Math.round(wall)}s over ${budget.wallSeconds}s`);
  if (over.length > 0) return { verdict: 'over', wall, cpu, reason: over.join(', ') };
  return { verdict: 'within', wall, cpu, reason: '' };
}

/** The table the gate prints: each lane, then the totals and the starting load. */
export function formatTable({ lanes, startLoad, result }) {
  const rows = lanes.map(
    (lane) => `  ${lane.name.padEnd(24)} wall ${lane.wall.toFixed(1)}s  cpu ${lane.cpu.toFixed(1)}s`
  );
  const verdict = result.reason ? `${result.verdict}: ${result.reason}` : result.verdict;
  return [
    'gate: lane times',
    ...rows,
    `  total wall ${result.wall.toFixed(1)}s, cpu ${result.cpu.toFixed(1)}s, start load ${startLoad.toFixed(1)}`,
    `  suite budget: ${verdict}`,
  ].join('\n');
}
