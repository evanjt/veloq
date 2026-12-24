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
const CLOCK_AGREEMENT_MS = 2000;

/** An offset this close to zero is zero: a correct clock records what it always did. */
const CLOCK_SNAP_MS = 3000;

export interface FixClock {
  /** Fix time minus phone clock, in ms. Zero until a candidate stands. */
  offset: number;
  /** A candidate that disagrees with the offset, waiting for the next fix to confirm it. */
  pending: number | null;
  /**
   * How far the phone clock was set since the offset was read, until the next fixes say whether
   * they follow it. A receiver's fixes do not move with the phone, so they move the offset by
   * minus the step, and a phone-stamped fix leaves it. A late batch reads lower than the truth by
   * its delay, so only a batch that reads a step's worth away from the offset is taken as the
   * receiver's.
   */
  step: number | null;
}

export const unsetFixClock: FixClock = { offset: 0, pending: null, step: null };

/** The clock after the phone's was set by `step` ms. A zero step changes nothing. */
export function stepFixClock(clock: FixClock, step: number): FixClock {
  if (step === 0) return clock;
  return { offset: clock.offset, pending: null, step: (clock.step ?? 0) + step };
}

interface FixClockReading {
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
  const { step } = clock;
  if (step !== null && batch) {
    const receiverReads = clock.offset - step;
    const followsReceiver =
      step > 0
        ? candidate <= receiverReads + CLOCK_SNAP_MS
        : candidate >= receiverReads - CLOCK_SNAP_MS;
    if (followsReceiver && Math.abs(step) > CLOCK_SNAP_MS) {
      const offset = Math.abs(candidate) <= CLOCK_SNAP_MS ? 0 : candidate;
      return { clock: { offset, pending: null, step: null }, accept: true };
    }
  }
  if (Math.abs(candidate - clock.offset) <= CLOCK_SNAP_MS) {
    return { clock: { offset: clock.offset, pending: null, step: null }, accept: true };
  }
  if (batch && candidate < clock.offset) return { clock, accept: true };
  const { pending } = clock;
  if (pending !== null && Math.abs(candidate - pending) <= CLOCK_AGREEMENT_MS) {
    const offset = Math.abs(candidate) <= CLOCK_SNAP_MS ? 0 : candidate;
    return { clock: { offset, pending: null, step: null }, accept: true };
  }
  return { clock: { offset: clock.offset, pending: candidate, step }, accept: batch };
}
