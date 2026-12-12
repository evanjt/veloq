import { colourTokens } from '@/theme';
import {
  buildGradientLineStops,
  gradeStepColour,
  gradientStepExpression,
  buildGradientLineStops as buildInStyle,
} from '@/features/maps/lib/gradientLineColor';
import type { MapStyleType } from '@/features/maps/components/mapStyles';
import { expectValidLineProgressStep } from '@/__tests__/__shared__/lineProgressStep';

const STYLES: MapStyleType[] = ['light', 'dark', 'satellite'];

const token = (style: MapStyleType, step: string) =>
  (colourTokens.light as Record<string, string>)[`map-${style}-div-${step}`];

const buildGradientLineStopsGradientLineStops = (
  grade: number[] | undefined,
  distance: number[] | undefined,
  maxStops?: number,
  hasPosition?: boolean[]
) => buildInStyle(grade, distance, 'light', maxStops, hasPosition);

const progressOf = (stops: (string | number)[]) => stops.filter((_, i) => i % 2 === 0) as number[];

const climb = { grade: [...Array(10).fill(8), -8, -8], distance: [] as number[] };

describe('gradeStepColour', () => {
  /**
   * Scenario: the activity line coloured by grade, drawn over the light, dark or
   * satellite base map.
   *
   * Expected behaviour: each grade band takes the base map's own diverging step,
   * a colour always means one band rather than a blend, and ground within 2 % of
   * flat takes the base's grey.
   */

  describe.each(STYLES)('on the %s base map', (style) => {
    it.each([
      [-25, 'cool-3'],
      [-10.5, 'cool-3'],
      [-10, 'cool-2'],
      [-7, 'cool-2'],
      [-5, 'cool-1'],
      [-2.5, 'cool-1'],
      [-2, 'mid'],
      [-1.9, 'mid'],
      [0, 'mid'],
      [1.9, 'mid'],
      [2, 'mid'],
      [2.1, 'warm-1'],
      [5, 'warm-1'],
      [7, 'warm-2'],
      [10, 'warm-2'],
      [10.1, 'warm-3'],
      [40, 'warm-3'],
    ])('a grade of %s %% takes the %s step', (grade, step) => {
      expect(token(style, step)).toMatch(/^#[0-9A-F]{6}$/i);
      expect(gradeStepColour(grade, style)).toBe(token(style, step));
    });

    it('takes grey for a sample with no grade', () => {
      expect(gradeStepColour(NaN, style)).toBe(token(style, 'mid'));
    });

    it('colours the line stops in that base map steps', () => {
      const stops = buildGradientLineStops([-12, 0, 12], [0, 50, 100], style)!;
      expect(stops).toEqual([
        0,
        token(style, 'cool-3'),
        0.5,
        token(style, 'mid'),
        1,
        token(style, 'warm-3'),
      ]);
    });
  });

  vaultIt('gives each base map its own colours for one grade', () => {
    const colours = STYLES.map((style) => gradeStepColour(7, style));
    expect(new Set(colours).size).toBe(STYLES.length);
  });

  describe('gradientStepExpression', () => {
    it('steps from one band to the next rather than blending between them', () => {
      expect(gradientStepExpression([0, '#000001', 0.4, '#000002', 1, '#000003'])).toEqual([
        'step',
        ['line-progress'],
        '#000001',
        0.4,
        '#000002',
        1,
        '#000003',
      ]);
    });

    it('holds one colour for a line that never changes band', () => {
      expect(gradientStepExpression([0, '#000001', 1, '#000001'])).toEqual([
        'step',
        ['line-progress'],
        '#000001',
        1,
        '#000001',
      ]);
    });

    it('is a step MapLibre accepts for a line that never changes band', () => {
      const stops = buildGradientLineStops([3, 4, 5], [0, 50, 100], 'light')!;
      const expression = gradientStepExpression(stops);
      expectValidLineProgressStep(expression);
      expect(expression.slice(2)).toEqual([token('light', 'warm-1'), 1, token('light', 'warm-1')]);
    });
  });
});

describe('gradientLineStops', () => {
  beforeAll(() => {
    climb.distance = [...Array.from({ length: 10 }, (_, i) => i * 10), 150, 200];
  });

  /**
   * Scenario: line-gradient places each stop by the fraction of the drawn line's
   * length, while the grade stream is sampled by time.
   * Expected behaviour: a stop sits at its sample's fraction of the distance, so
   * a slow climb and a fast descent each colour their own half of the line.
   */

  /** Progress values out of the alternating `[progress, colour, ...]` stops. */

  /** Ten samples climbing over the first 100 m, then two descending the next 100 m. */

  describe('buildGradientLineStops', () => {
    it('places each stop at its fraction of the distance', () => {
      const stops = buildGradientLineStopsGradientLineStops(climb.grade, climb.distance);
      expect(stops).not.toBeNull();
      const progress = progressOf(stops!);
      expect(progress).toEqual([0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.75, 1]);
    });

    it('puts the top of the climb at the halfway length, not at its index fraction', () => {
      const grade = [...Array(3600).fill(6), ...Array(720).fill(-6)];
      const distance = [
        ...Array.from({ length: 3600 }, (_, i) => (i * 10_000) / 3600),
        ...Array.from({ length: 720 }, (_, i) => 10_000 + ((i + 1) * 10_000) / 720),
      ];
      const stops = buildGradientLineStopsGradientLineStops(grade, distance)!;
      const lastClimbStop = stops.lastIndexOf(gradeStepColour(6, 'light')) - 1;
      expect(stops[lastClimbStop] as number).toBeCloseTo(0.5, 1);
      expect(stops[lastClimbStop] as number).toBeLessThan(0.51);
    });

    it('keeps progress strictly increasing through a stop with the recorder running', () => {
      const grade = [2, 2, 2, 2, 2, 4];
      const distance = [0, 50, 50, 50, 50, 100];
      const progress = progressOf(buildGradientLineStopsGradientLineStops(grade, distance)!);
      expect(progress).toEqual([0, 0.5, 1]);
    });

    it('measures from where the distance stream starts', () => {
      const progress = progressOf(
        buildGradientLineStopsGradientLineStops([1, 2, 3], [500, 550, 700])!
      );
      expect(progress).toEqual([0, 0.25, 1]);
    });

    vaultIt('falls back to index when distance is missing, short, decreasing or flat', () => {
      const grade = [1, 2, 3, 4, 5];
      const byIndex = [0, 0.25, 0.5, 0.75, 1];
      for (const distance of [undefined, [0, 10, 20], [0, 10, 5, 20, 30], [0, 0, 0, 0, 0]]) {
        expect(progressOf(buildGradientLineStopsGradientLineStops(grade, distance)!)).toEqual(
          byIndex
        );
      }
    });

    it('ends at 1 when the stride skips the last sample', () => {
      const grade = Array(250).fill(3);
      const distance = Array.from({ length: 250 }, (_, i) => i * 4);
      const progress = progressOf(buildGradientLineStopsGradientLineStops(grade, distance)!);
      expect(progress[progress.length - 1]).toBe(1);
      expect(progress.every((p, i) => i === 0 || p > progress[i - 1])).toBe(true);
    });

    it('draws nothing for fewer than two samples', () => {
      expect(buildGradientLineStopsGradientLineStops(undefined, undefined)).toBeNull();
      expect(buildGradientLineStopsGradientLineStops([3], [0])).toBeNull();
    });

    it('rebases fractions to the samples that have a position', () => {
      const grade = [5, 5, 1, 2, 3, 4, 9];
      const distance = [0, 100, 200, 300, 400, 500, 600];
      const hasPosition = [false, false, true, true, true, true, false];
      const progress = progressOf(
        buildGradientLineStopsGradientLineStops(grade, distance, 100, hasPosition)!
      );
      expect(progress[0]).toBe(0);
      expect(progress[1]).toBeCloseTo(1 / 3);
      expect(progress[progress.length - 1]).toBe(1);
    });

    it('ignores a mask whose length does not match the streams', () => {
      const withMask = buildGradientLineStopsGradientLineStops([1, 2, 3], [0, 50, 100], 100, [
        true,
      ]);
      expect(withMask).toEqual(buildGradientLineStopsGradientLineStops([1, 2, 3], [0, 50, 100]));
    });
  });
});
