/**
 * Whether this phone also accepts a linked device on the same network without
 * the relay. The engine's settings store holds it, so it survives a restart and
 * a fresh install reads it as off.
 */

import { settings } from 'veloqrs';

const KEY = 'link_direct';

export function linkDirectOn(): boolean {
  try {
    return settings.getSetting(KEY) === '1';
  } catch {
    return false;
  }
}

export function setLinkDirect(on: boolean): void {
  settings.setSetting(KEY, on ? '1' : '0');
}
