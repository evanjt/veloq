/** The engine's Garmin pull calls, behind the shared engine layer. */

import { type FfiGarminPull, settings, sync } from 'veloqrs';

/** Pull Garmin's rides now: a paused pass goes on and a stopped one starts. */
export const pullGarminNow = (): boolean => sync.pullGarminNow();

/** Try the rides the pull gave up on again, from a fresh walk of the history. */
export const retryGarminGivenUp = (): boolean => sync.retryGarminGivenUp();

/**
 * The Garmin pull as the engine's background jobs hold it. Undefined while no
 * key is held or the engine could not answer.
 */
export function readGarminPull(): FfiGarminPull | undefined {
  try {
    return settings.getBackgroundJobsData()?.garminPull;
  } catch {
    // empty-on-error: undefined is "could not answer", and the row stays away.
    return undefined;
  }
}
