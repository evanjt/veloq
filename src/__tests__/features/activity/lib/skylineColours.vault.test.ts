import { FfiSkylineBasis, type FfiSkyline } from 'veloqrs';
import { skylineColours } from '@/features/activity/lib/skylineColours';
import { zoneColorsDark, zoneColorsLight } from '@/theme';

describe('skyline zone colours', () => {
  // The engine hands over zones already clamped to 1 to 7.
  function makeColorPayload(durations: number[], zones: number[], zoneBasis = 1): FfiSkyline {
    return {
      basis: zoneBasis === 2 ? FfiSkylineBasis.HeartRate : FfiSkylineBasis.Power,
      intervals: zones.map((zone, i) => ({ zone, seconds: durations[i] ?? 0 })),
      zones: [],
    };
  }

  function resolveColours(skyline: FfiSkyline, isDark: boolean): string[] {
    return skylineColours(skyline, isDark);
  }

  vaultIt('selects palette by zone basis (power vs HR)', () => {
    const power = resolveColours(makeColorPayload([300, 120], [2, 6], 1), false);
    expect(power).toEqual([zoneColorsLight.zone2, zoneColorsLight.zone6]);

    const hr = resolveColours(makeColorPayload([300, 200], [1, 4], 2), false);
    expect(hr).toEqual([zoneColorsLight.zone1, zoneColorsLight.zone4]);
  });

  vaultIt('keeps power Z7 in its palette colour in light mode', () => {
    expect(resolveColours(makeColorPayload([300], [7], 1), false)).toEqual([zoneColorsLight.zone7]);
  });

  vaultIt('swaps Z7 to the dark zone fill on either basis but leaves HR Z5 untouched', () => {
    expect(resolveColours(makeColorPayload([300], [7], 1), true)).toEqual([zoneColorsDark.zone7]);
    expect(resolveColours(makeColorPayload([300], [7], 2), true)).toEqual([zoneColorsDark.zone7]);
    expect(zoneColorsDark.zone7).not.toBe(zoneColorsLight.zone7);
    expect(resolveColours(makeColorPayload([300], [5], 2), true)).toEqual([zoneColorsDark.zone5]);
  });

  vaultIt('colours the end zones of the palette', () => {
    expect(resolveColours(makeColorPayload([300, 60], [7, 1], 1), false)).toEqual([
      zoneColorsLight.zone7,
      zoneColorsLight.zone1,
    ]);
    expect(resolveColours(makeColorPayload([300], [7], 2), false)).toEqual([zoneColorsLight.zone7]);
  });
});
