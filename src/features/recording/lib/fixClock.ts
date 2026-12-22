/**
 * The clock a GPS fix is stamped with is the receiver's, and the recording is laid out on the
 * phone's. The two are the same on a phone with a correct clock and differ by a fixed amount on
 * one without. A session keeps that amount, the offset, and places every fix on the phone's
 * clock by subtracting it.
 *
 * The offset is taken from fixes. A fix's candidate is its time minus the phone clock at arrival.
 * Live fixes agree on a candidate and a cached position does not, so a candidate stands only once
 * two consecutive fixes give the same one.
 */

/** Two candidates this close are the same clock. */
export const CLOCK_AGREEMENT_MS = 2000;

/** An offset this close to zero is zero: a correct clock records what it always did. */
export const CLOCK_SNAP_MS = 3000;

export interface FixClock {
  /** Fix time minus phone clock, in ms. Zero until a candidate stands. */
  offset: number;
  /** A candidate that disagrees with the offset, waiting for the next fix to confirm it. */
  pending: number | null;
}

export const unsetFixClock: FixClock = { offset: 0, pending: null };

export interface FixClockReading {
  clock: FixClock;
  /** False for a fix that disagrees with the standing offset and is not yet confirmed. */
  accept: boolean;
}

/**
 * Reads one fix against the session's clock. A foreground fix arrives as it is made, so its
 * candidate is exact. A background batch arrives late and every candidate in it is lower than the
 * truth by the delay, so a batch is read by its newest fix and can raise the offset, never lower
 * it.
 */
export function readFixClock(
  clock: FixClock,
  fixTime: number,
  now: number,
  { batch = false }: { batch?: boolean } = {}
): FixClockReading {
  const candidate = fixTime - now;
  if (Math.abs(candidate - clock.offset) <= CLOCK_SNAP_MS) {
    return { clock: { offset: clock.offset, pending: null }, accept: true };
  }
  if (batch && candidate < clock.offset) return { clock, accept: true };
  const { pending } = clock;
  if (pending !== null && Math.abs(candidate - pending) <= CLOCK_AGREEMENT_MS) {
    const offset = Math.abs(candidate) <= CLOCK_SNAP_MS ? 0 : candidate;
    return { clock: { offset, pending: null }, accept: true };
  }
  return { clock: { offset: clock.offset, pending: candidate }, accept: batch };
}
