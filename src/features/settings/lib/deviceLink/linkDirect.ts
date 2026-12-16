/**
 * Whether this phone also accepts a linked device on the same network without
 * the relay. The engine's settings store holds it, so it survives a restart. It
 * is on unless the athlete turned it off, and the engine decides from the same
 * stored value whether the listener opens.
 */

import { settings } from 'veloqrs';
import { writeSettingNow } from '@/shared/storage/settingsStorage';

const KEY = 'link_direct';

export function linkDirectOn(): boolean {
  try {
    return settings.getSetting(KEY) !== '0';
  } catch {
    return true;
  }
}

/** False when the switch could not be stored. */
export function setLinkDirect(on: boolean): boolean {
  return writeSettingNow(KEY, on ? '1' : '0');
}
