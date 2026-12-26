/**
 * The watch's section sync: the next batch a watch is owed, its answer naming what it holds, and
 * how many sections it confirmed. Each composing read runs on a Rust thread.
 */

import type {
  FfiWatchChoice,
  FfiWatchPlan,
  FfiWatchSectionCounts,
  FfiWatchSectionRow,
  FfiWatchSetting,
} from '../../generated/veloqrs';
import type { DelegateHost } from '../host';

/**
 * The next batch of sections the watch `watchId` is owed, as the JSON message to send in sync
 * `sync` at `place`, or undefined when it holds what it should or the engine is closed. With no
 * answer from the watch the same first batch is owed again. `hereLat` and `hereLng` are the
 * phone's position, when the athlete already allows it to be read, and the same for every batch of
 * a sync: the sections of the area it is in go first. `today` is the local date (`YYYY-MM-DD`):
 * the plan's batches go before any section's, and without it the plan is passed over.
 */
export async function watchSectionBatch(
  host: DelegateHost,
  watchId: string,
  sync: number,
  place: number,
  now: number,
  hereLat?: number,
  hereLng?: number,
  today?: string
): Promise<string | undefined> {
  if (!host.ready) return undefined;
  return host.timedAsync('watchSectionBatch', () =>
    host.engine.sections().watchSectionBatch(watchId, sync, place, now, hereLat, hereLng, today)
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

/**
 * The watch settings, each with the athlete's choice and whether the watch `watchId` confirmed
 * it. Undefined while the engine is closed.
 */
export function watchSettings(host: DelegateHost, watchId: string): FfiWatchSetting[] | undefined {
  if (!host.ready) return undefined;
  return host.timed('watchSettings', () => host.engine.sections().watchSettings(watchId));
}

/**
 * Choose a watch setting (`show_sections`, `buzz_finish` or `buzz_rest`). It is owed to every
 * watch until that watch confirms it. False while the engine is closed.
 */
export function setWatchSetting(host: DelegateHost, key: string, on: boolean): boolean {
  if (!host.ready) return false;
  host.timed('setWatchSetting', () => host.engine.sections().setWatchSetting(key, on));
  return true;
}

/** The plan as the watch `watchId` holds it, from `today`. Undefined while the engine is closed. */
export async function watchPlan(
  host: DelegateHost,
  watchId: string,
  today: string
): Promise<FfiWatchPlan | undefined> {
  if (!host.ready) return undefined;
  return host.timedAsync('watchPlan', () => host.engine.sections().watchPlan(watchId, today));
}

/** The sections the watch `watchId` is owed, in the order sent. Empty while the engine is closed. */
export async function watchSectionList(
  host: DelegateHost,
  watchId: string,
  now: number,
  hereLat?: number,
  hereLng?: number
): Promise<FfiWatchSectionRow[]> {
  if (!host.ready) return [];
  return host.timedAsync('watchSectionList', () =>
    host.engine.sections().watchSectionList(watchId, now, hereLat, hereLng)
  );
}

/** Always include a section on the watch, leave it out, or undefined to let the ranking decide. */
export function watchSectionSetChoice(
  host: DelegateHost,
  sectionId: string,
  choice: FfiWatchChoice | undefined
): void {
  host.write('watchSectionSetChoice', () =>
    host.engine.sections().watchSectionSetChoice(sectionId, choice)
  );
}
