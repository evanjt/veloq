/** The engine's Garmin pull calls, behind the shared engine layer. */

import { type FfiGarminPull, settings } from 'veloqrs';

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
