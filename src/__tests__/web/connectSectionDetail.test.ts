/**
 * Scenario: the section page places the engine's performance read for its
 * charts and tables.
 *
 * Expected behaviour: a range and a sport become the engine's ask, a direction
 * keeps only its own laps oldest first, the histogram's bins are the engine's,
 * a direction with no stats has no row, and a delta curve reads the engine's
 * floats with a gap where the lap does not cover.
 */

import { preset, type Period } from '../../../web/connect/period';
import { askOf, binsOf, deltasOf, pointsOf } from '../../../web/connect/sectionDetail';
import { singles } from '../__shared__/connectDemoBase';

const point = (lapId: string, direction: string, activityDate: number, speed = 5) => ({
  lapId,
  activityId: lapId,
  activityName: lapId,
  activityDate,
  speed,
  sectionTime: 100,
  direction,
  isBest: false,
  isRecentBest: false,
  recordGapSecs: null,
});

const PERFORMANCE = {
  chartData: {
    hasReverseRuns: true,
    points: [point('c', 'forward', 30), point('a', 'forward', 10), point('r', 'reverse', 20)],
  },
  histograms: {
    forward: { startSecs: 100, binWidthSecs: 10, counts: [2, 0, 1] },
    reverse: null,
  },
  performances: {
    forwardStats: { avgTime: 120, lastActivity: 30, count: 2, avgSpeed: 4, outsideBandCount: 1 },
    reverseStats: null,
    bestForwardRecord: { bestForwardTime: 98 },
    bestReverseRecord: null,
  },
  bestForwardIsRecord: true,
  bestReverseIsRecord: false,
  curves: {
    gridStepM: 25,
    forward: {
      referenceActivityId: 'a',
      laps: [
        { activityId: 'b', startIndex: 7, activityDate: 20, deltaSecs: singles([0, 1.5, NaN]) },
        { activityId: 'a', startIndex: 3, activityDate: 10, deltaSecs: singles([0, -2]) },
      ],
    },
    reverse: null,
  },
} as never;

describe('the performance ask', () => {
  const today = new Date(2026, 10, 12, 15, 30);

  it('names the period in days back from today and the sport, and leaves the sport to the engine when none is chosen', () => {
    expect(askOf('s1', preset('last90Days'), 'Ride', today)).toEqual({
      id: 's1',
      timeRangeDays: 90,
      timeRangeEnd: null,
      sportFilter: 'Ride',
      highlightActivityId: null,
    });
    expect(askOf('s1', preset('allTime'), null, today).timeRangeDays).toBeGreaterThan(20 * 365);
    expect(askOf('s1', preset('last12Months'), null, today).sportFilter).toBeNull();
  });

  it('ends a past range at its last second, so its figures stop there', () => {
    const year2024: Period = { kind: 'custom', from: '2024-01-01', to: '2024-12-31' };
    const yesterday: Period = { kind: 'custom', from: '2026-11-01', to: '2026-11-11' };
    expect(askOf('s1', year2024, null, today).timeRangeEnd).toBe(
      Date.UTC(2024, 11, 31, 23, 59, 59) / 1000
    );
    expect(askOf('s1', preset('lastYear'), null, today).timeRangeEnd).toBe(
      Date.UTC(2025, 11, 31, 23, 59, 59) / 1000
    );
    expect(askOf('s1', yesterday, null, today).timeRangeEnd).toBe(
      Date.UTC(2026, 10, 11, 23, 59, 59) / 1000
    );
  });

  it('has no end for a period that reaches today, or for all time', () => {
    const endsToday: Period = { kind: 'custom', from: '2026-11-01', to: '2026-11-12' };
    expect(askOf('s1', preset('last90Days'), null, today).timeRangeEnd).toBeNull();
    expect(askOf('s1', endsToday, null, today).timeRangeEnd).toBeNull();
    expect(askOf('s1', preset('allTime'), null, today).timeRangeEnd).toBeNull();
  });
});

describe('the directions', () => {
  it('keeps the laps of one direction, oldest first', () => {
    expect(pointsOf(PERFORMANCE, 'forward').map((p) => p.lapId)).toEqual(['a', 'c']);
    expect(pointsOf(PERFORMANCE, 'reverse').map((p) => p.lapId)).toEqual(['r']);
  });

  it('has the engine histogram bins for a direction and none for one without', () => {
    expect(binsOf(PERFORMANCE, 'forward')).toEqual([
      { low: 100, high: 110, count: 2 },
      { low: 110, high: 120, count: 0 },
      { low: 120, high: 130, count: 1 },
    ]);
    expect(binsOf(PERFORMANCE, 'reverse')).toEqual([]);
  });
});

describe('the ahead or behind laps', () => {
  it('hands one direction its laps and the grid step', () => {
    const set = deltasOf(PERFORMANCE, 'forward');
    expect(set?.gridStepM).toBe(25);
    expect(set?.direction.laps.map((lap) => lap.activityId)).toEqual(['b', 'a']);
    expect(set?.direction.referenceActivityId).toBe('a');
  });
});
