import { preset } from '../../../web/connect/period';
import {
  rankedAttempts,
  referenceTimeOf,
  routePageAsks,
  sideOf,
  spreadBins,
  type Attempt,
} from '../../../web/connect/routesDetail';

const attempt = (activityId: string, movingTime: number, date = 0): Attempt => ({
  activityId,
  name: activityId,
  date,
  speed: 1000 / movingTime,
  movingTime,
  isBest: false,
  avgHr: null,
  avgPower: null,
  elevationGain: 0,
});

describe('connectPageRouteViews', () => {
  /**
   * Scenario: a route's detail draws three views of its attempts (over time, spread, ahead or
   * behind) and an attempts table from the engine's reads.
   *
   * Expected behaviour: each attempt carries its gap to the fastest and its rank, ties sharing a
   * rank; an attempt is ahead of a reference when it took less time; the reference is the one the
   * engine names when it is among the attempts, else the fastest; the spread view draws the
   * engine's bins as they are; the record steps and the delta lines skip what is not a number.
   */

  describe('the ranked attempts', () => {
    it('gives each attempt its gap to the fastest and its place, ties sharing one', () => {
      const ranked = rankedAttempts([
        attempt('slow', 700),
        attempt('fast', 600),
        attempt('tie', 600),
        attempt('mid', 650),
      ]);
      const byId = Object.fromEntries(ranked.map((row) => [row.activityId, [row.gap, row.rank]]));
      expect(byId).toEqual({ fast: [0, 1], tie: [0, 1], mid: [50, 3], slow: [100, 4] });
    });
  });

  describe('ahead or behind a reference', () => {
    it('is ahead when the attempt took less time, behind when more, level when equal', () => {
      expect(sideOf(590, 600)).toBe('ahead');
      expect(sideOf(610, 600)).toBe('behind');
      expect(sideOf(600, 600)).toBe('level');
    });

    it('takes the reference time from the named attempt when it is among the rows', () => {
      const rows = [attempt('a', 500), attempt('b', 700)];
      expect(referenceTimeOf(rows, 'b')).toBe(700);
    });

    it('falls back to the fastest when none is named or the name is not among the rows', () => {
      const rows = [attempt('a', 500), attempt('b', 700)];
      expect(referenceTimeOf(rows, null)).toBe(500);
      expect(referenceTimeOf(rows, 'gone')).toBe(500);
      expect(referenceTimeOf([], 'gone')).toBeNull();
    });
  });

  describe('the spread bins', () => {
    it('turns the engine bins into ranges, each as wide as the engine says', () => {
      expect(spreadBins({ startSecs: 600, binWidthSecs: 30, counts: [2, 0, 5] })).toEqual([
        { low: 600, high: 630, count: 2 },
        { low: 630, high: 660, count: 0 },
        { low: 660, high: 690, count: 5 },
      ]);
    });
  });

  describe('the route page asks', () => {
    /**
     * Scenario: a route's page reads its performance for the period it shows.
     *
     * Expected behaviour: a past range ends at its last second, so the engine's figures stop
     * there as the page shows them; a range that reaches today has no end, and the attempts
     * read takes no range.
     */
    const today = new Date(2026, 10, 12, 15, 30);

    it('ends the performance read at the end of a past range', () => {
      const asks = routePageAsks(
        'r1',
        { kind: 'custom', from: '2024-01-01', to: '2024-12-31' },
        today
      );
      expect(asks.performance.timeRangeEnd).toBe(Date.UTC(2024, 11, 31, 23, 59, 59) / 1000);
    });

    it('has no end for a range that reaches today', () => {
      expect(routePageAsks('r1', preset('last90Days'), today).performance.timeRangeEnd).toBeNull();
    });

    it('keeps the days back from today the engine cuts its start from', () => {
      expect(routePageAsks('r1', preset('last90Days'), today).performance.timeRangeDays).toBe(90);
    });
  });
});
