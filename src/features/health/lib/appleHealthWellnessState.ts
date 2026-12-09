import { getSetting, removeSetting, setSetting } from '@/shared/storage';
import type { AppleWellnessStore } from './appleHealthWellness';

const SINCE_KEY = 'apple_health.wellness_since';
const ENABLED_KEY = 'apple_health.wellness_enabled';

/**
 * Where the Apple Health wellness read stands: whether the athlete turned it
 * on for the source, and the first day not yet read. Both are held in the
 * engine's settings, so a library wipe clears them.
 */
export const appleWellnessStore: AppleWellnessStore & {
  isEnabled(): Promise<boolean>;
  setEnabled(on: boolean): Promise<void>;
  /** Forget the watermark and the switch. */
  clear(): Promise<void>;
} = {
  load: () => getSetting(SINCE_KEY),
  save: (day) => setSetting(SINCE_KEY, day),
  isEnabled: async () => (await getSetting(ENABLED_KEY)) === 'true',
  setEnabled: (on) => (on ? setSetting(ENABLED_KEY, 'true') : removeSetting(ENABLED_KEY)),
  clear: async () => {
    await removeSetting(SINCE_KEY);
    await removeSetting(ENABLED_KEY);
  },
};
