/**
 * The Rust basemap tile store, as the app reaches it.
 *
 * `veloqrs` reaches the Turbo Module at import time, and the modules that use
 * the store are loaded in tests and on web, where that module does not exist.
 * So the store is required when it is first asked for, and this file is the
 * only place that does it.
 */
import type { BasemapManagerLike } from 'veloqrs';

/**
 * The store. Throws where there is no native module, which is the test bench
 * and the web, so a caller that must not fail wraps it in its own try.
 */
export function basemapStore(): BasemapManagerLike {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const veloq = require('veloqrs') as typeof import('veloqrs');
  return veloq.basemapStore();
}

/** The store, or null where there is no native module. */
export function basemapStoreOrNull(): BasemapManagerLike | null {
  try {
    return basemapStore();
  } catch {
    return null;
  }
}
