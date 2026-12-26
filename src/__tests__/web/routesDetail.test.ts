import { preset } from '../../../web/connect/period';
import {
  attemptsOf,
  hasBothDirections,
  referenceTimeOf,
  routePageAsks,
  sideOf,
  spreadBins,
  type Attempt,
} from '../../../web/connect/routesDetail';

const attempt = (
  activityId: string,
  movingTime: number,
  date = 0,
  standing: { rank: number | null; gap: number | null } = { rank: null, gap: null }
): Attempt => ({
  activityId,
  name: activityId,
  date,
  speed: 1000 / movingTime,
  paceText: null,
  sportType: null,
  movingTime,
  isBest: false,
  direction: 'same',
  ...standing,
  avgHr: null,
  avgPower: null,
  elevationGain: 0,
});

describe('connectPageRouteViews', () => {
  /**
   * Scenario: a route's detail draws three views of its attempts (over time, spread, ahead or
   * behind) and an attempts table from the engine's reads.
   *
   * Expected behaviour: each attempt carries the gap and rank the engine answered; an attempt is
   * ahead of a reference when it took less time; the reference is the one the engine
   * names when it is among the attempts, else the fastest; the spread view draws the engine's
   * bins as they are; the record steps and the delta lines skip what is not a number.
   */

  describe('the attempts table order', () => {
    it("orders by the engine's rank and gap, an attempt with none after the rest", () => {
      const rows = [
        attempt('cut', 900, 1),
        attempt('slow', 1300, 2, { rank: 2, gap: 100 }),
        attempt('fast', 1200, 3, { rank: 1, gap: 0 }),
      ];
      const ids = (column: 'rank' | 'gap', descending: boolean) =>
        attemptsOf(rows, { column, descending }).map((row) => row.activityId);
      expect(ids('rank', false)).toEqual(['fast', 'slow', 'cut']);
      expect(ids('rank', true)).toEqual(['slow', 'fast', 'cut']);
      expect(ids('gap', false)).toEqual(['fast', 'slow', 'cut']);
    });

    it('takes no place from the attempt the engine did not count', () => {
      // An attempt outside the band took 900 s, faster than the 1200 s record: it holds no rank and
      // the record keeps rank 1 with no gap, as the engine answered.
      const rows = [
        attempt('cut', 900, 1),
        attempt('record', 1200, 2, { rank: 1, gap: 0 }),
        attempt('next', 1300, 3, { rank: 2, gap: 100 }),
      ];
      const ordered = attemptsOf(rows, { column: 'rank', descending: false });
      expect(ordered.map((row) => [row.activityId, row.rank, row.gap])).toEqual([
        ['record', 1, 0],
        ['next', 2, 100],
        ['cut', null, null],
      ]);
    });

    it('leaves the rows as they were', () => {
      const rows = [attempt('b', 2, 1), attempt('a', 1, 2)];
      attemptsOf(rows, { column: 'time', descending: false });
      expect(rows.map((row) => row.activityId)).toEqual(['b', 'a']);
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

    it('has no reference time when none is named or the name is not among the rows', () => {
      const rows = [attempt('a', 500), attempt('b', 700)];
      expect(referenceTimeOf(rows, null)).toBeNull();
      expect(referenceTimeOf(rows, 'gone')).toBeNull();
      expect(referenceTimeOf([], 'gone')).toBeNull();
    });
  });

  describe('the direction column', () => {
    it('shows only when the route has attempts both ways', () => {
      const one = [attempt('a', 500), attempt('b', 700)];
      const both = [...one, { ...attempt('c', 600), direction: 'reverse' }];
      expect(hasBothDirections(one)).toBe(false);
      expect(hasBothDirections(both)).toBe(true);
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
