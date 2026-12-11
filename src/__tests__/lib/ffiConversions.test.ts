import {
  fromWallClockSeconds,
  castDirection,
  castLapDirection,
  toDirectionStats,
  convertActivityPortions,
  ensureFinite,
} from '@/shared/ffi/ffiConversions';

describe('ensureFinite', () => {
  it('returns a finite value unchanged', () => {
    expect(ensureFinite(42.5)).toBe(42.5);
    expect(ensureFinite(0)).toBe(0);
    expect(ensureFinite(-17)).toBe(-17);
  });

  vaultIt('returns fallback for NaN', () => {
    expect(ensureFinite(NaN)).toBe(0);
    expect(ensureFinite(NaN, 99)).toBe(99);
  });

  it('returns fallback for Infinity and -Infinity', () => {
    expect(ensureFinite(Infinity)).toBe(0);
    expect(ensureFinite(-Infinity, 7)).toBe(7);
  });

  vaultIt('returns fallback for null and undefined', () => {
    expect(ensureFinite(null)).toBe(0);
    expect(ensureFinite(undefined)).toBe(0);
    expect(ensureFinite(null, -1)).toBe(-1);
  });
});

describe('fromWallClockSeconds', () => {
  it('reads the stamp as the wall clock it carries, in the device zone', () => {
    // 2026-01-15 23:30, the athlete's wall clock stamped as UTC
    const date = fromWallClockSeconds(Date.UTC(2026, 0, 15, 23, 30) / 1000);
    expect(date).not.toBeNull();
    expect(date!.getFullYear()).toBe(2026);
    expect(date!.getMonth()).toBe(0); // January
    expect(date!.getDate()).toBe(15);
    expect(date!.getHours()).toBe(23);
    expect(date!.getMinutes()).toBe(30);
  });

  vaultIt('returns null for null', () => {
    expect(fromWallClockSeconds(null)).toBeNull();
  });

  /** Every engine timestamp crosses as a number now, so a large one is a
   *  plain double and not a bigint. */
  it('handles a timestamp past the year 2038', () => {
    const date = fromWallClockSeconds(4_102_444_800);
    expect(date).not.toBeNull();
    expect(date!.getFullYear()).toBe(2100);
  });

  it('handles negative timestamp (before epoch)', () => {
    const date = fromWallClockSeconds(-86400);
    expect(date).not.toBeNull();
    // Dec 31, 1969
    expect(date!.getFullYear()).toBe(1969);
    expect(date!.getMonth()).toBe(11);
    expect(date!.getDate()).toBe(31);
  });
});

describe('castDirection', () => {
  vaultIt('returns "reverse" for "reverse"', () => {
    expect(castDirection('reverse')).toBe('reverse');
  });

  vaultIt('returns "same" for null', () => {
    expect(castDirection(null)).toBe('same');
  });
});

describe('castLapDirection', () => {
  vaultIt('keeps "partial", which a lap with no time carries', () => {
    expect(castLapDirection('partial')).toBe('partial');
    expect(castLapDirection('reverse')).toBe('reverse');
    expect(castLapDirection('anything else')).toBe('same');
    expect(castLapDirection(null)).toBe('same');
  });
});

describe('toDirectionStats', () => {
  it('converts valid input with Date conversion', () => {
    const result = toDirectionStats({
      avgTime: 120.5,
      lastActivity: 1768435200,
      count: 5,
      outsideBandCount: 2,
    });
    expect(result).not.toBeNull();
    expect(result!.avgTime).toBe(120.5);
    expect(result!.lastActivity).toBeInstanceOf(Date);
    expect(result!.lastActivity!.getFullYear()).toBe(2026);
    expect(result!.count).toBe(5);
    expect(result!.outsideBandCount).toBe(2);
  });

  vaultIt('returns null for null input', () => {
    expect(toDirectionStats(null)).toBeNull();
  });

  vaultIt('carries the average pace text the engine wrote, null where it wrote none', () => {
    const pace = { metricText: '5:34', imperialText: '8:57' };
    expect(toDirectionStats({ count: 2, avgPaceText: pace })!.avgPaceText).toEqual(pace);
    expect(toDirectionStats({ count: 2 })!.avgPaceText).toBeNull();
  });

  vaultIt('handles avgTime null', () => {
    const result = toDirectionStats({ avgTime: null, lastActivity: 1768435200, count: 3 });
    expect(result).not.toBeNull();
    expect(result!.avgTime).toBeNull();
  });
});

describe('convertActivityPortions', () => {
  vaultIt('casts directions correctly', () => {
    const portions = [
      { id: '1', direction: 'same', distance: 100 },
      { id: '2', direction: 'reverse', distance: 200 },
    ];
    const result = convertActivityPortions(portions);
    expect(result).toHaveLength(2);
    expect(result![0].direction).toBe('same');
    expect(result![1].direction).toBe('reverse');
  });

  vaultIt('returns undefined for null', () => {
    expect(convertActivityPortions(null)).toBeUndefined();
  });

  it('preserves all non-direction fields', () => {
    const portions = [{ direction: 'same', id: 'a1', distance: 500, startIndex: 0, endIndex: 10 }];
    const result = convertActivityPortions(portions);
    expect(result![0].id).toBe('a1');
    expect(result![0].distance).toBe(500);
    expect(result![0].startIndex).toBe(0);
    expect(result![0].endIndex).toBe(10);
  });
});
