import { getSetting, removeSetting, setSetting } from '@/shared/storage';
import type { AppleAnchorStore } from './appleHealthSync';

/**
 * The anchor of the last stored Apple Health page. It is sync state held in
 * the engine's settings, so a library wipe clears it and the next read starts
 * over.
 */
export const appleHealthAnchorStore: AppleAnchorStore & {
  /** Forget the anchor, so the next read starts from the whole history. */
  clear(): Promise<void>;
} = {
  load: () => getSetting('apple_health.anchor'),
  save: (anchor) => setSetting('apple_health.anchor', anchor),
  clear: () => removeSetting('apple_health.anchor'),
};
