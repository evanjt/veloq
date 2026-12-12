import { colors, colourTokens, colorWithOpacity, darkColors, opacity } from '@/theme';
import { zoneColour, zoneTint } from '@/theme/zoneColour';
import { intervalBandToken, resolveBandColour } from '@/features/stats/lib';
import { intervalChips } from '@/features/activity/lib/intervalChips';
import { skylineColours } from '@/features/activity/lib/skylineColours';
import type { ActivityInterval } from '@/types';
import { FfiIntervalKind } from 'veloqrs';
import {
  zoneColorsDark,
  zoneColorsLight,
  colors as colorsZoneTextOnTint,
  darkColors as darkColorsZoneTextOnTint,
} from '@/theme/colors';

function relativeLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const LIGHT_SURFACES = [colors.surfacePage, colors.surface, colors.surfaceRaised];

const DARK_SURFACES = [darkColors.surfacePage, darkColors.surface, darkColors.surfaceRaised];

const ZONES = [1, 2, 3, 4, 5, 6, 7];

function interval(kind: FfiIntervalKind, zone?: number): ActivityInterval {
  return {
    id: 1,
    kind,
    startTime: 0,
    endTime: 60,
    startIndex: 0,
    endIndex: 10,
    movingTime: 60,
    ...(zone === undefined ? {} : { zone }),
  };
}

const KINDS: [string, ActivityInterval][] = [
  ...ZONES.map((z): [string, ActivityInterval] => [
    `WORK Z${z}`,
    interval(FfiIntervalKind.Work, z),
  ]),
  ['WORK with no zone', interval(FfiIntervalKind.Work)],
  ['RECOVERY', interval(FfiIntervalKind.Recovery)],
  ['REST', interval(FfiIntervalKind.Rest)],
  ['WARMUP', interval(FfiIntervalKind.Warmup)],
  ['COOLDOWN', interval(FfiIntervalKind.Cooldown)],
];

function rgb(value: string): [number, number, number] {
  const rgba = value.match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/);
  if (rgba) return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])];
  return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)) as [number, number, number];
}

function over(tint: string, ground: string): [number, number, number] {
  const a = Number(tint.match(/, ([\d.]+)\)$/)?.[1]);
  const f = rgb(tint);
  const g = rgb(ground);
  return [0, 1, 2].map((i) => f[i] * a + g[i] * (1 - a)) as [number, number, number];
}

function luminance([r, g, b]: [number, number, number]): number {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function ratio(a: [number, number, number], b: [number, number, number]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

vaultDescribe('zoneColour', () => {
  /**
   * Scenario: a training zone is drawn as a bar, a chip dot, a skyline step or
   * a band, and washed as a tint behind a live value. Intervals are keyed on the
   * activity screen by the chip above the table and the band behind the chart.
   *
   * Expected behaviour: every zone's fill clears 3:1 on every surface of its
   * theme. Intensity is always the zone ladder: a work interval takes its zone,
   * or the chart series colour when it has none, recovery and rest take zone 1,
   * warm-up and cool-down the muted chart colour, and any other interval has no
   * band. An interval of any kind takes one colour on the chip and the band.
   */

  describe('zoneColour', () => {
    it.each(ZONES)('draws the zone %i fill at 3:1 or more on every dark surface', (zone) => {
      for (const ground of DARK_SURFACES) {
        expect(contrastRatio(zoneColour(zone, true), ground)).toBeGreaterThanOrEqual(3);
      }
    });

    it.each(ZONES)('draws the zone %i fill at 3:1 or more on every light surface', (zone) => {
      for (const ground of LIGHT_SURFACES) {
        expect(contrastRatio(zoneColour(zone, false), ground)).toBeGreaterThanOrEqual(3);
      }
    });

    it('clamps a zone outside the ladder to its ends', () => {
      expect(zoneColour(0, false)).toBe(zoneColour(1, false));
      expect(zoneColour(9, true)).toBe(zoneColour(7, true));
      expect(zoneTint(9, true)).toBe(zoneTint(7, true));
    });

    it('washes a zone at the faint tint in light and one step stronger in dark', () => {
      for (const zone of ZONES) {
        expect(zoneTint(zone, false)).toBe(
          colorWithOpacity(zoneColour(zone, false), opacity.tint2)
        );
        expect(zoneTint(zone, true)).toBe(colorWithOpacity(zoneColour(zone, true), opacity.tint3));
      }
    });
  });

  describe('one colour per interval kind', () => {
    it.each(KINDS.flatMap(([name, i]) => [true, false].map((d) => [name, i, d] as const)))(
      '%s takes the band colour on its chip (dark %s)',
      (_name, item, isDark) => {
        for (const scale of ['power', 'hr'] as const) {
          const token = intervalBandToken(item, scale);
          const [chip] = intervalChips([item], scale, isDark);
          expect(chip.color).toBe(resolveBandColour(token, isDark));
        }
      }
    );

    it.each([false, true])(
      'draws each kind of interval from the ladder by role, dark %s',
      (isDark) => {
        const tokens = colourTokens[isDark ? 'dark' : 'light'];
        const band = (item: ActivityInterval) =>
          resolveBandColour(intervalBandToken(item, 'power'), isDark);
        for (const zone of ZONES) {
          expect(band(interval(FfiIntervalKind.Work, zone))).toBe(zoneColour(zone, isDark));
        }
        expect(band(interval(FfiIntervalKind.Work))).toBe(tokens['chart-series']);
        expect(band(interval(FfiIntervalKind.Recovery))).toBe(zoneColour(1, isDark));
        expect(band(interval(FfiIntervalKind.Rest))).toBe(zoneColour(1, isDark));
        expect(band(interval(FfiIntervalKind.Warmup))).toBe(tokens['chart-muted']);
        expect(band(interval(FfiIntervalKind.Cooldown))).toBe(tokens['chart-muted']);
        expect(band(interval(FfiIntervalKind.Other))).toBeNull();
      }
    );
  });

  describe('skylineColours', () => {
    it.each(['power', 'hr'] as const)(
      'draws a %s zone 7 step in the dark zone fill',
      (zoneBasis) => {
        const [colour] = skylineColours(
          { zoneBasis, intervals: [{ zone: 7 }] } as unknown as Parameters<
            typeof skylineColours
          >[0],
          true
        );
        expect(colour).toBe(zoneColour(7, true));
      }
    );
  });
});

vaultDescribe('zoneRamp', () => {
  /**
   * The zone ramp has one owner. Power and heart rate read the same seven
   * intervals.icu steps through `zoneColour`, and each scheme reads its own fill
   * ladder, so no surface can paint one scheme's steps on the other's ground.
   */

  describe('training zone ramp', () => {
    it('gives the light scheme the light fill ladder, in order', () => {
      expect(ZONES.map((z) => zoneColour(z, false))).toEqual(Object.values(zoneColorsLight));
    });

    it('gives the dark scheme the dark fill ladder, in order', () => {
      expect(ZONES.map((z) => zoneColour(z, true))).toEqual([
        zoneColorsDark.zone1,
        zoneColorsDark.zone2,
        zoneColorsDark.zone3,
        zoneColorsDark.zone4,
        zoneColorsDark.zone5,
        zoneColorsDark.zone6,
        zoneColorsDark.zone7,
      ]);
      expect(zoneColour(7, true)).not.toBe(zoneColour(7, false));
    });

    it('reads each step from the token file, in both schemes', () => {
      for (const isDark of [false, true]) {
        const tokens = colourTokens[isDark ? 'dark' : 'light'];
        expect(ZONES.map((z) => zoneColour(z, isDark))).toEqual(
          ZONES.map((z) => tokens[`zone-${z}` as keyof typeof tokens])
        );
      }
    });

    it('carries no undefined step, which is what a renamed token would leave', () => {
      for (const isDark of [false, true]) {
        for (const z of ZONES) {
          expect(zoneColour(z, isDark)).toMatch(/^#[0-9A-F]{6}$/i);
        }
      }
    });
  });
});

vaultDescribe('zoneTextOnTint', () => {
  /**
   * Scenario: the live heart rate number and its zone name are drawn over the
   * zone's tint.
   * Expected behaviour: primary text clears 4.5:1 on every zone tint over every
   * surface of its theme, so no zone needs its own text tone.
   */

  describe('primary text on a zone tint', () => {
    it.each([
      ['light', false, colorsZoneTextOnTint],
      ['dark', true, darkColorsZoneTextOnTint],
    ])('clears 4.5:1 on every zone tint in %s mode', (_name, isDark, palette) => {
      for (const ground of [palette.surfacePage, palette.surface, palette.surfaceRaised]) {
        for (const zone of ZONES) {
          const tint = over(zoneTint(zone, isDark as boolean), ground);
          expect(ratio(rgb(palette.textPrimary), tint)).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  });
});
