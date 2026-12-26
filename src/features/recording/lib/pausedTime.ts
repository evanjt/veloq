/** A pause, in elapsed seconds since the recording started. */
export interface PauseInterval {
  start: number;
  end: number;
}

/**
 * Paused seconds overlapping the window `[from, to]`, both elapsed seconds
 * since the recording started. Stream times are wall clock, so any window
 * measured from them has to give the pauses inside it back.
 */
export function pausedSecondsBetween(
  intervals: readonly PauseInterval[],
  from: number,
  to: number
): number {
  if (!(to > from)) return 0;
  let total = 0;
  for (const { start, end } of intervals) {
    const lo = Math.max(start, from);
    const hi = Math.min(end, to);
    if (hi > lo) total += hi - lo;
  }
  return total;
}

/**
 * Moving seconds from the first stream point to `index`: stream time less the
 * pauses inside that span. An index outside the stream is clamped to it.
 */
export function movingSecondsAtIndex(
  time: readonly number[],
  intervals: readonly PauseInterval[],
  index: number
): number {
  if (time.length === 0) return 0;
  const first = time[0] ?? 0;
  const last = time[Math.max(0, Math.min(Math.round(index), time.length - 1))] ?? first;
  const elapsed = Math.max(0, last - first);
  return Math.max(0, elapsed - pausedSecondsBetween(intervals, first, last));
}

/** The wall elapsed seconds at which `moving` seconds of moving time had passed, given the pauses. */
export function wallSecondsAtMoving(moving: number, intervals: readonly PauseInterval[]): number {
  let wall = moving;
  for (const { start, end } of intervals) {
    if (start >= wall) break;
    wall += end - start;
  }
  return wall;
}
