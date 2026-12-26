/**
 * The watch's section sync: the next batch a watch is owed, its answer naming what it holds, and
 * how many sections it confirmed. Each composing read runs on a Rust thread.
 */

import type { FfiWatchSectionCounts } from '../../generated/veloqrs';
import type { DelegateHost } from '../host';

/**
 * The next batch of sections the watch `watchId` is owed, as the JSON message to send in sync
 * `sync` at `place`, or undefined when it holds what it should or the engine is closed. With no
 * answer from the watch the same first batch is owed again. `hereLat` and `hereLng` are the
 * phone's position, when the athlete already allows it to be read, and the same for every batch of
 * a sync: the sections of the area it is in go first.
 */
export async function watchSectionBatch(
  host: DelegateHost,
  watchId: string,
  sync: number,
  place: number,
  now: number,
  hereLat?: number,
  hereLng?: number
): Promise<string | undefined> {
  if (!host.ready) return undefined;
  return host.timedAsync('watchSectionBatch', () =>
    host.engine.sections().watchSectionBatch(watchId, sync, place, now, hereLat, hereLng)
  );
}

/**
 * Record the watch's `held` message, as it came, and answer how many sections it named. Null
 * while the engine is closed.
 */
export function watchSectionHeld(host: DelegateHost, message: string, now: number): number | null {
  if (!host.ready) return null;
  return host.timed('watchSectionHeld', () =>
    host.engine.sections().watchSectionHeld(message, now)
  );
}

/**
 * How many sections the watch `watchId` should hold, how many it confirmed and how many were sent
 * and not confirmed, against the position the sync passed. Undefined while the engine is closed.
 */
export async function watchSectionCounts(
  host: DelegateHost,
  watchId: string,
  now: number,
  hereLat?: number,
  hereLng?: number
): Promise<FfiWatchSectionCounts | undefined> {
  if (!host.ready) return undefined;
  return host.timedAsync('watchSectionCounts', () =>
    host.engine.sections().watchSectionCounts(watchId, now, hereLat, hereLng)
  );
}
