import { debug } from '@/shared/debug/debug';

import { veloqImageCache } from './modules';

const log = debug.create('ImageDiskCache');

/**
 * Empty the image loader's disk cache: Fresco's on Android, the shared URL cache
 * on iOS. The core `Image` fetches the athlete's profile photo through it, and
 * the cache keeps the response after the athlete's data is wiped. Never throws,
 * so the rest of the wipe goes on.
 */
export function clearImageDiskCache(): void {
  try {
    veloqImageCache()?.clearImageDiskCache();
  } catch (e) {
    log.warn('could not clear the image disk cache:', e);
  }
}
