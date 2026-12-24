// The core Jest lane is held to a time budget, not a count of files. The budget is the median CPU
// seconds of the first ten canary runs plus 20 %. CPU seconds are used since wall time moves with
// the machine's load. The budget refuses nothing: the build that crosses the line is rarely the
// one that made the suite slow. When the median of the last five runs is over it, one item is
// filed naming the slowest files, and no other until the budget is reset.

export const BASELINE_RUNS = 10;
export const RECENT_RUNS = 5;
export const MARGIN = 1.2;
export const SLOWEST = 10;

/** The median of a non-empty list of numbers. */
export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** The `count` slowest files of a `{ file, seconds }` list, slowest first. */
export function slowestFiles(files, count = SLOWEST) {
  return [...files]
    .sort((a, b) => b.seconds - a.seconds || a.file.localeCompare(b.file))
    .slice(0, count);
}

/** The budget in CPU seconds, or `null` until ten runs are recorded. */
export function budgetOf(runs) {
  if (runs.length < BASELINE_RUNS) return null;
  return median(runs.slice(0, BASELINE_RUNS).map((run) => run.cpu)) * MARGIN;
}

/**
 * Judges a history of `{ cpu, wall, slowest, filed? }` runs, oldest first. Returns `{ budget,
 * recent, file }`. `file` is true when the last five runs have a median over the budget and no
 * item was filed since the history began.
 */
export function judgeBudget(runs) {
  const budget = budgetOf(runs);
  if (budget === null || runs.length < BASELINE_RUNS + RECENT_RUNS) {
    return { budget, recent: null, file: false };
  }
  const recent = median(runs.slice(-RECENT_RUNS).map((run) => run.cpu));
  const alreadyFiled = runs.some((run) => run.filed === true);
  return { budget, recent, file: recent > budget && !alreadyFiled };
}

/** The title and body of the one item filed when the lane runs over its budget. */
export function overBudgetItem(runs, verdict) {
  const slowest = runs[runs.length - 1].slowest ?? [];
  return {
    title: `Core Jest lane is over its time budget: ${verdict.recent.toFixed(0)} CPU s against ${verdict.budget.toFixed(0)}`,
    body: [
      `The median of the last ${RECENT_RUNS} canary runs is ${verdict.recent.toFixed(1)} CPU seconds. The budget is ${verdict.budget.toFixed(1)}.`,
      '',
      'Slowest files in the latest run:',
      ...slowest.map((entry) => `- \`${entry.file}\` ${entry.seconds.toFixed(1)} s`),
    ].join('\n'),
  };
}
