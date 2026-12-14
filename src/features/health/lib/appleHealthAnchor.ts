import { getSetting, removeSetting, setSetting } from '@/shared/storage';
import type { AppleAnchorStore } from './appleHealthSync';

/**
 * An anchor saved by a read that carries every series starts with this. One
 * without it was saved before that, when the workouts it passed were stored
 * with no original, so it is not used and the whole history is read again.
 */
const SERIES_READ = 'series:';

/**
 * The anchor of the last stored Apple Health page. It is sync state held in
 * the engine's settings, which a wipe keeps, so the wipe forgets it by name and
 * the next read starts over.
 */
export const appleHealthAnchorStore: AppleAnchorStore & {
  /** Forget the anchor, so the next read starts from the whole history. */
  clear(): Promise<void>;
} = {
  load: async () => {
    const stored = await getSetting('apple_health.anchor');
    return stored?.startsWith(SERIES_READ) ? stored.slice(SERIES_READ.length) : null;
  },
  save: (anchor) => setSetting('apple_health.anchor', SERIES_READ + anchor),
  clear: () => removeSetting('apple_health.anchor'),
};
