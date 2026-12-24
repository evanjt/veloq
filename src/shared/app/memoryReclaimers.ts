import { releaseEngineMemory } from '@/shared/native/engineMemory';
import { queryClient } from '@/shared/query/QueryProvider';

import {
  clearNativeImageCache,
  registerReclaimer,
  TRIM_BACKGROUND,
  TRIM_COMPLETE,
  TRIM_MODERATE,
  TRIM_UI_HIDDEN,
} from './memoryPressure';

/**
 * Removes only unobserved queries, at every level. A query a mounted screen observes
 * is kept: removing it empties the screen, and its next invalidation has no pages to read.
 */
export function registerQueryCacheReclaimer(): () => void {
  return registerReclaimer({
    name: 'query-cache',
    minLevel: TRIM_UI_HIDDEN,
    release: () => {
      queryClient.removeQueries({ type: 'inactive' });
    },
  });
}

/**
 * Every decoded image is re-decoded from disk on the next draw, so the bitmap
 * cache goes once the process is a kill candidate.
 */
export function registerImageCacheReclaimer(): () => void {
  return registerReclaimer({
    name: 'image-cache',
    minLevel: TRIM_MODERATE,
    release: () => clearNativeImageCache(),
  });
}

/**
 * The engine's parked SQLite readers and page caches reopen and refill on the
 * next read, so they go once the process is in the background. Its LRUs and the
 * satellite rasters cost a recompute or a refetch, so they go only at the last
 * warning.
 */
export function registerEngineReclaimer(): () => void {
  return registerReclaimer({
    name: 'engine',
    minLevel: TRIM_BACKGROUND,
    release: (level) => void releaseEngineMemory(level >= TRIM_COMPLETE),
  });
}
