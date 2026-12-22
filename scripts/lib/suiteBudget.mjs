// The suite budget: how long the gate's and the canary's lanes may take, judged on the lane table
// the gate records. The figures sit in config/suite-budget.json: one wall-clock ceiling for the
// gate and one for the canary, each the slowest lane's wall time since the lanes run side by side.
// A run is judged only when the one-minute load average stayed under the ceiling, at the start and
// at every sample during the run, since a loaded machine inflates the time; over that load it is
// reported as not judged. CPU seconds are
// printed and never judged. A run over its ceiling fails.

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
 * load when the gate started and `peakLoad` the highest one sampled during the run. `missing` names lanes with no time record, which is a fault of the
 * gate and judged as such. `mode` is `gate` or `canary` and picks the wall ceiling.
 */
export function judge({ lanes, missing = [], startLoad, peakLoad = 0, budget, mode = 'canary' }) {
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
      reason: `not judged, load ${startLoad.toFixed(1)} at the start is not under ${budget.loadCeiling}`,
    };
  }
  if (peakLoad >= budget.loadCeiling) {
    return {
      verdict: 'unjudged',
      wall,
      cpu,
      reason: `not judged, load rose to ${peakLoad.toFixed(1)} during the run, not under ${budget.loadCeiling}`,
    };
  }
  const ceiling = mode === 'gate' ? budget.gateWallSeconds : budget.canaryWallSeconds;
  if (wall > ceiling) {
    return { verdict: 'over', wall, cpu, reason: `wall ${Math.round(wall)}s over ${ceiling}s` };
  }
  return { verdict: 'within', wall, cpu, reason: '' };
}

/** The table the gate prints: each lane, then the totals and the starting load. */
export function formatTable({ lanes, startLoad, peakLoad = 0, result }) {
  const rows = lanes.map(
    (lane) => `  ${lane.name.padEnd(24)} wall ${lane.wall.toFixed(1)}s  cpu ${lane.cpu.toFixed(1)}s`
  );
  const verdict = result.reason ? `${result.verdict}: ${result.reason}` : result.verdict;
  return [
    'gate: lane times',
    ...rows,
    `  total wall ${result.wall.toFixed(1)}s, cpu ${result.cpu.toFixed(1)}s, start load ${startLoad.toFixed(1)}, peak load ${Math.max(startLoad, peakLoad).toFixed(1)}`,
    `  suite budget: ${verdict}`,
  ].join('\n');
}
