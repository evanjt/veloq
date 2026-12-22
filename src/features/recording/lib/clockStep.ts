/**
 * The phone clock can be set during a ride, by hand or by a network correction, and a session
 * stamps everything with it. A boot clock that counts sleep and ignores the setting tells a step
 * from a sleep: both clocks move together across a sleep, and only the phone clock moves in a step.
 */

/** A difference this large between the two clocks' movement is a step, not drift. */
export const CLOCK_STEP_MS = 2000;

/** Both clocks as they read at one look. */
export interface ClockLook {
  phone: number;
  boot: number;
}

/**
 * How far the phone clock moved beyond the boot clock since `last`, in ms, or 0 when the
 * difference is within `CLOCK_STEP_MS` or there was no earlier look.
 */
export function clockStep(last: ClockLook | null, now: ClockLook): number {
  if (!last) return 0;
  const step = now.phone - last.phone - (now.boot - last.boot);
  return Math.abs(step) > CLOCK_STEP_MS ? step : 0;
}
