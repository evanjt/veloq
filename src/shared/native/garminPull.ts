/** The engine's Garmin pull calls, behind the shared engine layer. */

import { type FfiGarminPull, settings, sync } from 'veloqrs';

/** Try the rides the pull gave up on again, from a fresh walk of the history. */
export const retryGarminGivenUp = (): boolean => sync.retryGarminGivenUp();

/**
 * The Garmin pull as its job page holds it. Undefined while no
 * key is held or the engine could not answer.
 */
export function readGarminPull(): FfiGarminPull | undefined {
  try {
    return settings.getJobDetailData('garminPull')?.garminPull;
  } catch {
    // empty-on-error: undefined is "could not answer", and the row stays away.
    return undefined;
  }
}
