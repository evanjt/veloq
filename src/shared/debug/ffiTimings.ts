/** One FFI call as the timer records it: the export's name and how long it blocked. */
export interface FfiTimingSample {
  name: string;
  durationMs: number;
}

interface FfiTimingSummary {
  calls: number;
  totalMs: number;
  maxMs: number;
}

export interface FfiTimingWarning {
  level: 'warn' | 'error';
  message: string;
}

/** A call slower than this blocks the JS thread for longer than a frame budget allows. */
const SLOW_CALL_MS = 200;

/** Calls and their total and slowest duration per call name, in first-seen order. */
export function summariseFfiTimings(
  samples: readonly FfiTimingSample[]
): Map<string, FfiTimingSummary> {
  const summary = new Map<string, FfiTimingSummary>();
  for (const { name, durationMs } of samples) {
    const entry = summary.get(name) ?? { calls: 0, totalMs: 0, maxMs: 0 };
    entry.calls++;
    entry.totalMs += durationMs;
    entry.maxMs = Math.max(entry.maxMs, durationMs);
    summary.set(name, entry);
  }
  return summary;
}

/** One error per call name whose slowest call passed the budget. */
export function ffiTimingWarnings(
  summary: ReadonlyMap<string, FfiTimingSummary>
): FfiTimingWarning[] {
  const warnings: FfiTimingWarning[] = [];
  for (const [name, { maxMs }] of summary) {
    if (maxMs > SLOW_CALL_MS) {
      warnings.push({ level: 'error', message: `${name}: ${maxMs.toFixed(0)}ms (max)` });
    }
  }
  return warnings;
}
