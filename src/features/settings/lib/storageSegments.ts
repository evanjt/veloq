/**
 * The storage bar's segments, one per category, largest first.
 *
 * Each category keeps its own hue everywhere it is drawn, so a segment carries
 * the category's key and the colour is read from `storagePalette` by that key.
 * Every non-empty category is a segment: none is folded away, so no store's
 * size goes unshown.
 *
 * The platform's own total for the app may exceed the stores the bar knows
 * about. That remainder is not a category, so it is the one "Other" segment,
 * and the segments then sum to the platform total.
 */

import type { StorageLabelKey } from '@/theme';

export interface StorageCategory {
  labelKey: Exclude<StorageLabelKey, 'settings.storageOther'>;
  bytes: number;
}

interface StorageSegment {
  labelKey: StorageLabelKey;
  bytes: number;
}

/**
 * Largest first, an empty store dropped, a tie kept in the order given. With
 * `platformTotal` set, any part of it the stores do not account for is added as
 * Other; a total below the stores' sum adds nothing.
 */
export function storageSegments(
  categories: readonly StorageCategory[],
  platformTotal?: number | null
): StorageSegment[] {
  const segments: StorageSegment[] = categories
    .filter((c) => c.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes);
  const storeBytes = segments.reduce((sum, c) => sum + c.bytes, 0);
  const remainder = Math.max(0, (platformTotal ?? 0) - storeBytes);
  if (remainder > 0) {
    segments.push({ labelKey: 'settings.storageOther', bytes: remainder });
  }
  return segments;
}
