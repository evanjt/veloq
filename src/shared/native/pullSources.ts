/**
 * The one ask to pull the library's sources. The engine chooses the sources from
 * the library and starts the pulls it can, and the phone stores it hands back as
 * owed are read here. Each read stamps its source's row with how it ended.
 */
import { FfiSourceKind, sync, type FfiPullAll, type FfiPullTrigger } from 'veloqrs';

import { pullHealthConnect, readAppleHealthIfEnabled } from '@/features/health';

/**
 * Pull every connected source. `askForRoutes` is set by an ask the athlete
 * made, which may show the platform's route dialog. Null when the engine is not
 * open or cannot read the library, so nothing was asked.
 */
export function pullSources(
  trigger: FfiPullTrigger,
  { askForRoutes = false } = {}
): FfiPullAll | null {
  let pulled: FfiPullAll | null;
  try {
    pulled = sync.pullAll(trigger);
  } catch {
    // empty-on-error: a library that cannot be read is asked again by the next trigger.
    return null;
  }
  if (!pulled) return null;
  for (const kind of pulled.owed) {
    if (kind === FfiSourceKind.HealthConnect) void pullHealthConnect({ askForRoutes });
    else if (kind === FfiSourceKind.AppleHealth) void readAppleHealthIfEnabled();
  }
  return pulled;
}
