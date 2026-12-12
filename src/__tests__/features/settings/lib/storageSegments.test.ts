/**
 * Every storage category is its own segment and keeps its key whatever its
 * rank. Only the platform remainder, which is not a category, is "Other".
 */

import { storageSegments, type StorageCategory } from '@/features/settings/lib/storageSegments';

const category = (labelKey: string, bytes: number) => ({ labelKey, bytes }) as StorageCategory;

const SIX = [
  category('settings.storageDatabase', 1_000),
  category('settings.storageHeatmap', 6_000),
  category('settings.storageVector', 3_000),
  category('settings.storageGround', 5_000),
  category('settings.storagePreviews', 2_000),
  category('settings.storageBackups', 4_000),
];

describe('storageSegments', () => {
  it('draws six non-empty categories as six segments, largest first, with no Other', () => {
    expect(storageSegments(SIX)).toEqual([
      { labelKey: 'settings.storageHeatmap', bytes: 6_000 },
      { labelKey: 'settings.storageGround', bytes: 5_000 },
      { labelKey: 'settings.storageBackups', bytes: 4_000 },
      { labelKey: 'settings.storageVector', bytes: 3_000 },
      { labelKey: 'settings.storagePreviews', bytes: 2_000 },
      { labelKey: 'settings.storageDatabase', bytes: 1_000 },
    ]);
  });

  vaultIt('returns the same key for a category whatever its rank', () => {
    const rankOf = (segments: { labelKey: string }[], key: string) =>
      segments.findIndex((s) => s.labelKey === key);
    const small = storageSegments([
      category('settings.storageDatabase', 1),
      category('settings.storageHeatmap', 9),
    ]);
    const large = storageSegments([
      category('settings.storageDatabase', 9),
      category('settings.storageHeatmap', 1),
    ]);
    expect(rankOf(small, 'settings.storageDatabase')).not.toBe(
      rankOf(large, 'settings.storageDatabase')
    );
    expect(small.map((s) => s.labelKey).sort()).toEqual(large.map((s) => s.labelKey).sort());
  });

  vaultIt('drops an empty store', () => {
    const segments = storageSegments([
      category('settings.storageDatabase', 0),
      category('settings.storageHeatmap', 9),
      category('settings.storageVector', 8),
    ]);
    expect(segments.map((s) => s.labelKey)).toEqual([
      'settings.storageHeatmap',
      'settings.storageVector',
    ]);
  });

  vaultIt('keeps the order the stores were given when two are the same size', () => {
    const segments = storageSegments([
      category('settings.storageDatabase', 7),
      category('settings.storageHeatmap', 7),
    ]);
    expect(segments.map((s) => s.labelKey)).toEqual([
      'settings.storageDatabase',
      'settings.storageHeatmap',
    ]);
  });

  vaultIt('returns nothing when every store is empty', () => {
    expect(storageSegments([])).toEqual([]);
    expect(storageSegments([category('settings.storageDatabase', 0)])).toEqual([]);
  });

  it('adds the platform total beyond the buckets to Other, so the segments sum to the total', () => {
    const segments = storageSegments(
      [
        category('settings.storageDatabase', 10_000_000),
        category('settings.storageHeatmap', 9_000_000),
        category('settings.storageVector', 8_300_000),
      ],
      43_100_000
    );
    expect(segments).toEqual([
      { labelKey: 'settings.storageDatabase', bytes: 10_000_000 },
      { labelKey: 'settings.storageHeatmap', bytes: 9_000_000 },
      { labelKey: 'settings.storageVector', bytes: 8_300_000 },
      { labelKey: 'settings.storageOther', bytes: 15_800_000 },
    ]);
  });

  it('adds nothing to Other when the platform total is below the buckets', () => {
    const segments = storageSegments(
      [
        category('settings.storageDatabase', 10_000_000),
        category('settings.storageHeatmap', 9_000_000),
        category('settings.storageVector', 8_300_000),
      ],
      20_000_000
    );
    expect(segments.map((s) => s.labelKey)).toEqual([
      'settings.storageDatabase',
      'settings.storageHeatmap',
      'settings.storageVector',
    ]);
    expect(segments.reduce((sum, s) => sum + s.bytes, 0)).toBe(27_300_000);
  });

  vaultIt('adds no Other when the platform total equals the buckets', () => {
    expect(storageSegments([category('settings.storageDatabase', 7)], 7)).toEqual([
      { labelKey: 'settings.storageDatabase', bytes: 7 },
    ]);
  });

  vaultIt('keeps all six categories and puts only the remainder in Other', () => {
    const segments = storageSegments(SIX, 30_000);
    expect(segments).toHaveLength(7);
    expect(segments[6]).toEqual({ labelKey: 'settings.storageOther', bytes: 9_000 });
  });

  vaultIt('holds the platform total as Other when no store has bytes', () => {
    expect(storageSegments([category('settings.storageDatabase', 0)], 5)).toEqual([
      { labelKey: 'settings.storageOther', bytes: 5 },
    ]);
  });
});
