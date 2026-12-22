/**
 * The change signal of a stood-in WebDAV config. The real `useWebdavConfigState` re-renders its readers
 * when the config owner settles a read, a save or a clear. A test that stands in for the owner calls
 * `bumpWebdavConfig` after it moves its own state, and every mounted reader renders again.
 */
import { useSyncExternalStore } from 'react';

let version = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Tells every mounted reader that the stood-in config changed. */
export function bumpWebdavConfig(): void {
  version += 1;
  for (const listener of listeners) listener();
}

/** Re-renders the calling component whenever `bumpWebdavConfig` runs. */
export function useWebdavConfigVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}

/** A stand-in `useWebdavConfigState` that answers a settled config read by `read`. */
export function settledWebdavState(read: () => unknown) {
  return function useSettledWebdavState() {
    useWebdavConfigVersion();
    return { config: read(), unread: false };
  };
}
