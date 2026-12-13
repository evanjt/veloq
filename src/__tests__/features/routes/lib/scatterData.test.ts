import {
  placeEngineTrend,
  pickRequestedAttempt,
  type ScatterChartPoint,
  splitAndPositionChartData,
  nearestScatterPointIndex,
  scatterTimeTicks,
} from '@/features/routes/lib/scatterData';
import { fromWallClockSeconds } from '@/shared/ffi/ffiConversions';
import { atUtcOffset } from '@/__tests__/__shared__/fixedOffsetDate';
import type { PerformanceDataPoint } from '@/types';

const DAY = 86_400;

const START = 1_700_000_000;

const curve = [
  { time: START + 2 * DAY, value: 3, upper: 3.5, lower: 2.5 },
  { time: START + 12 * DAY, value: 4, upper: 4.5, lower: 3.5 },
];

function drawnAt(wallClockSeconds: number[]): { date: Date }[] {
  return wallClockSeconds.map((seconds) => ({ date: fromWallClockSeconds(seconds)! }));
}

function point(
  id: string,
  activityId: string,
  direction: 'forward' | 'reverse',
  isBest = false
): ScatterChartPoint {
  return { id, activityId, direction, isBest, x: 0 } as unknown as ScatterChartPoint;
}

type InputPoint = PerformanceDataPoint & { x: number };

function pointRoutePerformanceChartData(overrides: Partial<InputPoint>): InputPoint {
  return {
    date: new Date('2024-06-15'),
    speed: 5,
    activityId: 'a',
    x: 0,
    ...overrides,
  } as InputPoint;
}

const NEAR_TOP = { x: 0.5, y: 0.05 };

const NEAR_BOTTOM = { x: 0.5, y: 0.95 };

/** Drawn points as the chart builds them: each engine date through the wall-clock owner. */

describe('placeEngineTrend', () => {
  it('places the engine curve on the drawn points date range, 0.02 to 0.98', () => {
    // Drawn points run day 0 to day 14: an excluded attempt widens the axis
    // beyond the curve's own span.
    const drawn = drawnAt([START + 0 * DAY, START + 14 * DAY]);
    const placed = placeEngineTrend(curve, drawn)!;
    expect(placed[0].x).toBeCloseTo(0.02 + (2 / 14) * 0.96, 12);
    expect(placed[1].x).toBeCloseTo(0.02 + (12 / 14) * 0.96, 12);
    expect(placed[1]).toMatchObject({ y: 4, upper: 4.5, lower: 3.5 });
  });

  it('spans the whole axis when the curve covers every drawn point', () => {
    const drawn = drawnAt([START + 2 * DAY, START + 12 * DAY]);
    const placed = placeEngineTrend(curve, drawn)!;
    expect(placed[0].x).toBeCloseTo(0.02, 12);
    expect(placed[1].x).toBeCloseTo(0.98, 12);
  });

  it.each([-5, 10])(
    'puts the curve and the drawn points on one scale at UTC offset %d',
    (offsetHours) => {
      atUtcOffset(offsetHours, () => {
        const drawn = drawnAt([START + 2 * DAY, START + 7 * DAY, START + 12 * DAY]);
        const placed = placeEngineTrend(curve, drawn)!;
        expect(placed[0].x).toBeCloseTo(0.02, 12);
        expect(placed[1].x).toBeCloseTo(0.98, 12);
      });
    }
  );

  it('gives no trend when the engine has no curve or nothing is drawn', () => {
    const drawn = drawnAt([START]);
    expect(placeEngineTrend(undefined, drawn)).toBeNull();
    expect(placeEngineTrend([], drawn)).toBeNull();
    expect(placeEngineTrend(curve, [])).toBeNull();
  });
});

/**
 * Scenario: one ride crossed a section both ways, and a record press names the traversal.
 * Expected behaviour: the picked point is that direction's, never the first listed.
 */

describe('pickRequestedAttempt', () => {
  const points = [
    point('loop-f', 'loop', 'forward', true),
    point('loop-r', 'loop', 'reverse', true),
    point('other-r', 'other', 'reverse'),
  ];

  it('picks the reverse traversal of a ride that ran both ways when reverse is asked', () => {
    expect(pickRequestedAttempt(points, 'loop', 'reverse')?.id).toBe('loop-r');
  });

  it('picks the forward traversal when forward is asked', () => {
    expect(pickRequestedAttempt(points, 'loop', 'forward')?.id).toBe('loop-f');
  });

  it('prefers the rung best within the direction', () => {
    const lapped = [point('a-1', 'a', 'forward'), point('a-2', 'a', 'forward', true)];
    expect(pickRequestedAttempt(lapped, 'a', 'forward')?.id).toBe('a-2');
  });

  it('picks the named lap over the rung best when a lap id is given', () => {
    const lapped = [point('a-1', 'a', 'forward'), point('a-2', 'a', 'forward', true)];
    expect(pickRequestedAttempt(lapped, 'a', 'forward', 'a-1')?.id).toBe('a-1');
  });

  it('falls back to the activity in the other direction when that one is not plotted', () => {
    expect(pickRequestedAttempt(points, 'other', 'forward')?.id).toBe('other-r');
  });

  vaultIt('returns undefined for an activity not plotted', () => {
    expect(pickRequestedAttempt(points, 'missing', 'forward')).toBeUndefined();
  });
});

/**
 * Tests for scatter-chart data-prep helpers.
 */

describe('splitAndPositionChartData', () => {
  it('says which directions have a drawn point', () => {
    const result = splitAndPositionChartData([
      pointRoutePerformanceChartData({ date: new Date('2024-01-01'), speed: 4, sectionTime: 250 }),
      pointRoutePerformanceChartData({
        date: new Date('2024-03-01'),
        speed: 12,
        sectionTime: 85,
        direction: 'reverse',
      }),
    ]);
    expect(result.drawn).toEqual({ forward: true, reverse: true });
  });

  vaultIt('has no reverse direction when only forward attempts exist', () => {
    const result = splitAndPositionChartData([
      pointRoutePerformanceChartData({ speed: 4, sectionTime: 250 }),
    ]);
    expect(result.drawn).toEqual({ forward: true, reverse: false });
  });

  it('counts an excluded attempt as drawn, since it is plotted dimmed', () => {
    const result = splitAndPositionChartData([
      pointRoutePerformanceChartData({
        speed: 4,
        sectionTime: 250,
        direction: 'reverse',
        isExcluded: true,
      }),
    ]);
    expect(result.drawn.reverse).toBe(true);
    expect(result.reversePoints).toEqual([]);
  });

  vaultIt('returns EMPTY_SPLIT for empty input', () => {
    const result = splitAndPositionChartData([]);
    expect(result.allPoints).toEqual([]);
    expect(result.forwardPoints).toEqual([]);
    expect(result.reversePoints).toEqual([]);
  });

  it('returns EMPTY_SPLIT when no points have valid dates', () => {
    const result = splitAndPositionChartData([
      // @ts-expect-error - deliberately invalid date
      pointRoutePerformanceChartData({ date: 'not-a-date' }),
      pointRoutePerformanceChartData({ date: new Date('not a date') }),
    ]);
    expect(result.allPoints).toEqual([]);
  });

  vaultIt('places a single point with normalised x ~0.02', () => {
    const result = splitAndPositionChartData([
      pointRoutePerformanceChartData({ speed: 3, sectionTime: 300 }),
    ]);
    expect(result.allPoints).toHaveLength(1);
    expect(result.forwardPoints).toHaveLength(1);
    expect(result.allPoints[0].x).toBeCloseTo(0.02, 5);
  });

  it('splits forward vs reverse points correctly', () => {
    const pts: InputPoint[] = [
      pointRoutePerformanceChartData({ date: new Date('2024-01-01'), speed: 5 }),
      pointRoutePerformanceChartData({
        date: new Date('2024-02-01'),
        speed: 6,
        direction: 'reverse',
      }),
      pointRoutePerformanceChartData({ date: new Date('2024-03-01'), speed: 4 }),
    ];
    const result = splitAndPositionChartData(pts);
    expect(result.forwardPoints).toHaveLength(2);
    expect(result.reversePoints).toHaveLength(1);
  });

  it('carries the engine record flag through on the point it was set on', () => {
    const pts: InputPoint[] = [
      pointRoutePerformanceChartData({
        activityId: 'fast',
        date: new Date('2024-01-01'),
        speed: 7,
        sectionTime: 300,
      }),
      pointRoutePerformanceChartData({
        activityId: 'record',
        date: new Date('2024-02-01'),
        speed: 6,
        sectionTime: 290,
        isBest: true,
      }),
    ];
    const result = splitAndPositionChartData(pts);
    expect(result.allPoints.filter((p) => p.isBest).map((p) => p.activityId)).toEqual(['record']);
  });

  /**
   * Scenario: 20 forward attempts near 8 m/s and one GPS glitch at 20 m/s
   * the athlete excluded, shown with the eye toggle so it can be reviewed.
   *
   * Expected behaviour: the glitch is drawn and tappable, but the direction's
   * count is the one without it, so a visibility
   * toggle never changes the chart's answer.
   */
  it('leaves an excluded attempt out of the points the count reads', () => {
    const attempts = Array.from({ length: 20 }, (_, i) =>
      pointRoutePerformanceChartData({
        activityId: `a${i}`,
        date: new Date(Date.UTC(2024, 0, 1 + i * 3)),
        speed: 8 + (i % 3) * 0.1,
        sectionTime: 100,
      })
    );
    const glitch = pointRoutePerformanceChartData({
      activityId: 'glitch',
      date: new Date(Date.UTC(2024, 1, 15)),
      speed: 20,
      sectionTime: 40,
      isExcluded: true,
    });
    const reverseGlitch = pointRoutePerformanceChartData({
      activityId: 'reverse-glitch',
      date: new Date(Date.UTC(2024, 1, 16)),
      speed: 20,
      direction: 'reverse',
      isExcluded: true,
    });

    const without = splitAndPositionChartData(attempts);
    const shown = splitAndPositionChartData([...attempts, glitch, reverseGlitch]);

    expect(shown.allPoints).toHaveLength(22);
    expect(shown.forwardPoints).toHaveLength(20);
    expect(shown.reversePoints).toHaveLength(0);
    expect(shown.forwardPoints.map((p) => p.activityId)).toEqual(
      without.forwardPoints.map((p) => p.activityId)
    );
  });

  it('normalises x to the range [0.02, 0.98] across the date span', () => {
    const pts: InputPoint[] = [
      pointRoutePerformanceChartData({ date: new Date('2024-01-01'), speed: 4 }),
      pointRoutePerformanceChartData({ date: new Date('2024-06-01'), speed: 5 }),
      pointRoutePerformanceChartData({ date: new Date('2024-12-31'), speed: 6 }),
    ];
    const result = splitAndPositionChartData(pts);
    const xs = result.allPoints.map((p) => p.x);
    expect(xs[0]).toBeCloseTo(0.02, 5);
    expect(xs[xs.length - 1]).toBeCloseTo(0.98, 5);
    expect(xs[1]).toBeGreaterThan(xs[0]);
    expect(xs[1]).toBeLessThan(xs[2]);
  });

  it('sorts points by date before assigning x coordinates', () => {
    const pts: InputPoint[] = [
      pointRoutePerformanceChartData({ date: new Date('2024-03-01'), speed: 5, activityId: 'c' }),
      pointRoutePerformanceChartData({ date: new Date('2024-01-01'), speed: 4, activityId: 'a' }),
      pointRoutePerformanceChartData({ date: new Date('2024-02-01'), speed: 6, activityId: 'b' }),
    ];
    const result = splitAndPositionChartData(pts);
    expect(result.allPoints.map((p) => p.activityId)).toEqual(['a', 'b', 'c']);
  });
});

/**
 * Scenario: a section chart drawn on the time axis, tapped near the top edge.
 * Expected behaviour: the tap resolves against the axis the chart draws, so a
 * traversal that is fastest by time wins even when another is fastest by speed.
 * The two disagree whenever the matched portion's distance varies between
 * traversals.
 */

describe('nearestScatterPointIndex', () => {
  it('picks the shortest time when the chart draws the time axis', () => {
    const points = [
      { x: 0.5, y: 100 },
      { x: 0.5, y: 200 },
    ];
    expect(nearestScatterPointIndex(points, NEAR_TOP, [200, 100])).toBe(0);
    expect(nearestScatterPointIndex(points, NEAR_BOTTOM, [200, 100])).toBe(1);
  });

  it('picks the highest speed when the chart draws the speed axis', () => {
    const points = [
      { x: 0.5, y: 5 },
      { x: 0.5, y: 8 },
    ];
    expect(nearestScatterPointIndex(points, NEAR_TOP, [5, 8])).toBe(1);
    expect(nearestScatterPointIndex(points, NEAR_BOTTOM, [5, 8])).toBe(0);
  });

  vaultIt('does not fall back to the speed ranking on a time-axis chart', () => {
    // Traversal 0 is the fastest by time and the slowest by speed, which is
    // what a shorter matched portion looks like.
    const byTime = [
      { x: 0.5, y: 100 },
      { x: 0.5, y: 200 },
    ];
    expect(nearestScatterPointIndex(byTime, NEAR_TOP, [200, 100])).toBe(0);
  });

  it('separates on x when the y values tie', () => {
    const points = [
      { x: 0.1, y: 10 },
      { x: 0.9, y: 10 },
    ];
    expect(nearestScatterPointIndex(points, { x: 0.85, y: 0.5 }, [10, 10])).toBe(1);
  });

  it('skips points with no value on the drawn axis', () => {
    const points = [
      { x: 0.5, y: null },
      { x: 0.5, y: Number.NaN },
      { x: 0.5, y: 42 },
    ];
    expect(nearestScatterPointIndex(points, NEAR_TOP, [0, 100])).toBe(2);
  });

  vaultIt('returns -1 for an empty set and for one with no drawable value', () => {
    expect(nearestScatterPointIndex([], NEAR_TOP, [0, 1])).toBe(-1);
    expect(nearestScatterPointIndex([{ x: 0, y: null }], NEAR_TOP, [0, 1])).toBe(-1);
  });
});

describe('scatterTimeTicks', () => {
  const at = (date: Date): ScatterChartPoint => ({ ...point('p', 'a', 'forward'), date });

  it('puts month starts at their place between the first and last attempt', () => {
    const first = new Date(2026, 8, 7);
    const last = new Date(2026, 11, 3);
    const ticks = scatterTimeTicks([at(first), at(last)], 4);
    expect(ticks.map((tick) => new Date(tick.value).getMonth())).toEqual([9, 10, 11]);
    const october = ticks[0]!;
    const share = (october.value - first.getTime()) / (last.getTime() - first.getTime());
    expect(october.x).toBeCloseTo(0.02 + share * 0.96);
  });

  it('has no ticks for one attempt or none', () => {
    expect(scatterTimeTicks([], 4)).toEqual([]);
    expect(scatterTimeTicks([at(new Date(2026, 8, 7))], 4)).toEqual([]);
  });
});
