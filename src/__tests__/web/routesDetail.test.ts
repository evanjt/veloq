import {
  rankedAttempts,
  referenceTimeOf,
  sideOf,
  spreadBins,
  type Attempt,
  ATTEMPT_COLUMNS,
  attemptsOf,
  extraAttemptColumns,
  historyRowsOf,
  panelsOf,
  performanceAsk,
  pressedAttempts,
  yearPeriod,
  type Performance,
} from '../../../web/connect/routesDetail';
import { experimentalPanels } from '../../../web/connect/insights';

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

const attemptConnectPageRoutesDetail = (over: Partial<Attempt>): Attempt => ({
  activityId: 'a',
  name: 'Ride',
  date: 1000,
  speed: 5,
  movingTime: 600,
  isBest: false,
  avgHr: null,
  avgPower: null,
  elevationGain: 0,
  ...over,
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

    vaultIt('keeps the rows in the order they came', () => {
      const ranked = rankedAttempts([attempt('b', 2), attempt('a', 1)]);
      expect(ranked.map((row) => row.activityId)).toEqual(['b', 'a']);
    });

    vaultIt('has no rows for no attempts', () => {
      expect(rankedAttempts([])).toEqual([]);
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

    vaultIt('has no bins for a direction with fewer than three attempts', () => {
      expect(spreadBins(null)).toEqual([]);
    });
  });
});

vaultDescribe('connectPageRoutesDetail', () => {
  /**
   * Scenario: the routes and sections pages draw a selected row's performance
   * chart, attempts table and history from the phone's reads.
   *
   * Expected behaviour: chart points sit by date and speed inside the plot and
   * mark the best; attempts sort by the column pressed and reverse on a second press; history rows name the
   * activities their chips draw, oldest first.
   */

  describe('the performance ask', () => {
    it('asks the range in days with no sport and no highlight by default', () => {
      expect(performanceAsk('s1', 365)).toEqual({
        id: 's1',
        timeRangeDays: 365,
        sportFilter: null,
        timeRangeEnd: null,
        highlightActivityId: null,
      });
    });
  });

  describe('the attempts table', () => {
    const rows = [
      attemptConnectPageRoutesDetail({ activityId: 'old', date: 100, movingTime: 500, speed: 6 }),
      attemptConnectPageRoutesDetail({ activityId: 'new', date: 300, movingTime: 700, speed: 4 }),
      attemptConnectPageRoutesDetail({ activityId: 'mid', date: 200, movingTime: 600, speed: 5 }),
    ];
    const ids = (list: Attempt[]) => list.map((row) => row.activityId);

    it('opens newest first', () => {
      expect(ids(attemptsOf(rows, { column: 'date', descending: true }))).toEqual([
        'new',
        'mid',
        'old',
      ]);
    });

    it('orders by time and by speed in either direction', () => {
      expect(ids(attemptsOf(rows, { column: 'time', descending: false }))).toEqual([
        'old',
        'mid',
        'new',
      ]);
      expect(ids(attemptsOf(rows, { column: 'speed', descending: true }))).toEqual([
        'old',
        'mid',
        'new',
      ]);
    });

    it('keeps date order among equal times, and does not reorder its input', () => {
      const tied = [
        attemptConnectPageRoutesDetail({ activityId: 'late', date: 9, movingTime: 1 }),
        attemptConnectPageRoutesDetail({ activityId: 'early', date: 1, movingTime: 1 }),
      ];
      expect(ids(attemptsOf(tied, { column: 'time', descending: true }))).toEqual([
        'early',
        'late',
      ]);
      expect(ids(tied)).toEqual(['late', 'early']);
    });

    it('reverses on the same column and starts a new one in its natural order', () => {
      const start = { column: 'date', descending: true } as const;
      expect(pressedAttempts(start, 'date')).toEqual({ column: 'date', descending: false });
      expect(pressedAttempts(start, 'time')).toEqual({ column: 'time', descending: false });
      expect(pressedAttempts(start, 'speed')).toEqual({ column: 'speed', descending: true });
      expect(ATTEMPT_COLUMNS).toEqual(['name', 'date', 'time', 'gap', 'rank', 'speed']);
    });
  });

  describe('the history rows', () => {
    it('lists the ledger oldest first with the names of the activities it draws', () => {
      const rows = historyRowsOf({
        history: [
          { id: 2, at: '2026-02-01T00:00:00Z', kind: 'recut', details: null, geometryVersion: 2 },
          {
            id: 1,
            at: '2026-01-01T00:00:00Z',
            kind: 'formed',
            details: { around: ['x', 'gone'] } as never,
            geometryVersion: 1,
          },
        ],
        geometryVersions: [
          { version: 1, createdAt: '', milestone: false, pinned: false },
          { version: 2, createdAt: '', milestone: false, pinned: true },
        ],
        pinnedVersion: 2,
        names: [{ activityId: 'x', name: 'Morning loop', date: 5 }],
      });
      expect(rows.map((row) => row.kind)).toEqual(['formed', 'recut']);
      expect(rows[0]?.activities).toEqual(['Morning loop', 'gone']);
      expect(rows[1]).toMatchObject({ version: 2, pinned: true, activities: [] });
    });
  });

  describe('the detail panels', () => {
    const best = (id: string, time: number) =>
      ({ count: 1, bestTime: time, bestPace: 0, bestPaceText: null, bestActivityId: id }) as never;
    const year = (y: number, forward: unknown) =>
      ({
        year: y,
        traversalCount: 3,
        activityCount: 2,
        forward,
        reverse: null,
        months: [],
      }) as never;
    const floats = (...values: number[]) =>
      Buffer.from(new Float32Array(values).buffer).toString('base64');
    const performance = (over: Record<string, unknown>) =>
      ({
        calendarSummary: null,
        correlations: [],
        efficiencyTrend: null,
        curves: null,
        ...over,
      }) as unknown as Performance;

    it('lists the years as the summary sent them and marks the one holding the record', () => {
      const panels = panelsOf(
        performance({
          calendarSummary: {
            years: [year(2026, best('b', 300)), year(2025, best('a', 280)), year(2024, null)],
            forwardPr: best('a', 280),
            reversePr: null,
            sectionDistance: 1000,
          },
        }),
        'forward',
        { correlations: false }
      );
      expect(panels.years.map((row) => row.year)).toEqual([2026, 2025, 2024]);
      expect(panels.years.map((row) => row.record)).toEqual([false, true, false]);
      expect(panels.years.map((row) => row.bestTime)).toEqual([300, 280, null]);
      expect(panels.years[0]).toMatchObject({ traversals: 3, activities: 2 });
    });

    it('gives the medians of the direction on view per 100 m', () => {
      const set = {
        splitSummary: {
          medianSecs: floats(20, 21),
          lowerQuartileSecs: floats(19, 20),
          upperQuartileSecs: floats(22, 23),
          laps: [0, 1],
        },
      };
      const panels = panelsOf(
        performance({ curves: { splitStepM: 100, forward: set, reverse: null } }),
        'forward',
        {
          correlations: false,
        }
      );
      expect(panels.splits).toEqual([
        { fromM: 0, toM: 100, median: 20, lower: 19, upper: 22 },
        { fromM: 100, toM: 200, median: 21, lower: 20, upper: 23 },
      ]);
      expect(
        panelsOf(
          performance({ curves: { splitStepM: 100, forward: set, reverse: null } }),
          'reverse',
          {
            correlations: false,
          }
        ).splits
      ).toEqual([]);
    });

    it('draws the experimental panels only when their switch is on', () => {
      const read = performance({
        correlations: [
          {
            direction: 'same',
            variable: 'ctl',
            familySize: 3,
            strength: 'moderate',
            fasterWhen: 'higher',
            largestN: 20,
            reading: 'none',
            attemptsNeeded: null,
            demoted: false,
            result: { mover: { r: 0.3, n: 20, low: 0.1, high: 0.5 } },
          },
          {
            direction: 'same',
            variable: 'hrv',
            familySize: 3,
            strength: 'strong',
            fasterWhen: 'lower',
            largestN: 20,
            reading: 'none',
            attemptsNeeded: null,
            demoted: false,
            result: { mover: { r: -0.6, n: 20, low: -0.8, high: -0.2 } },
          },
          {
            direction: 'same',
            variable: 'weight',
            familySize: 3,
            strength: 'none',
            fasterWhen: null,
            largestN: 20,
            reading: 'none',
            attemptsNeeded: null,
            demoted: false,
            result: { inconclusive: { r: 0.02, n: 20, low: -0.4, high: 0.4 } },
          },
          {
            direction: 'same',
            variable: 'sleep_secs',
            familySize: 3,
            strength: 'none',
            fasterWhen: null,
            largestN: 20,
            reading: 'none',
            attemptsNeeded: null,
            demoted: false,
            result: { tooFew: { n: 2 } },
          },
          {
            direction: 'reverse',
            variable: 'ctl',
            familySize: 1,
            strength: 'none',
            fasterWhen: null,
            largestN: 0,
            reading: 'none',
            attemptsNeeded: null,
            demoted: false,
            result: { mover: { r: 0.9, n: 9, low: 0.5, high: 1 } },
          },
        ],
        efficiencyTrend: {
          sportType: 'Run',
          direction: 'improving',
          hrChangeBpm: -3,
          effortCount: 12,
          points: [],
        },
      });
      const off = panelsOf(read, 'forward', { correlations: false });
      expect(off.movesWith).toBeNull();
      expect(off.efficiency).toMatchObject({ sportType: 'Run', effortCount: 12 });
      const on = panelsOf(read, 'forward', { correlations: true });
      expect(on.movesWith?.map((row) => row.variable)).toEqual([
        'ctl',
        'hrv',
        'weight',
        'sleep_secs',
      ]);
      expect(on.movesWith?.[1]).toMatchObject({
        strength: 'strong',
        fasterWhen: 'lower',
        largestN: 20,
        reading: 'none',
        attemptsNeeded: null,
        demoted: false,
      });
      expect(on.efficiency).toMatchObject({
        sportType: 'Run',
        effortCount: 12,
      });
    });

    it('carries the efficiency trend as the engine sent it, with no direction word', () => {
      const read = performance({
        efficiencyTrend: {
          sectionId: 'section-0',
          sportType: 'Run',
          sectionName: 'Lap section',
          points: [],
          direction: 'improving',
          hrChangeBpm: -5.1,
          hrChangeIntervalBpm: 6.7,
          referencePaceSecsPerKm: 368,
          referencePowerWatts: null,
          effortCount: 12,
          effortsNeeded: 0,
          signalDelta: null,
        },
      });
      const { efficiency } = panelsOf(read, 'forward', { correlations: false });
      expect(efficiency).toEqual({
        sportType: 'Run',
        referencePaceSecsPerKm: 368,
        referencePowerWatts: null,
        hrChangeBpm: -5.1,
        hrChangeIntervalBpm: 6.7,
        effortCount: 12,
        effortsNeeded: 0,
      });
      expect(efficiency).not.toHaveProperty('direction');
    });

    it('gives no panel and no error for a read that carries nothing', () => {
      const empty = panelsOf(performance({}), 'forward', { correlations: true });
      expect(empty).toEqual({ years: [], splits: [], movesWith: [], efficiency: null });
    });

    it('reads the experimental switches from the phone settings', () => {
      const settings = (features: object) => ({
        values: [{ key: 'veloq-experimental', value: JSON.stringify({ features }) }],
      });
      expect(experimentalPanels(undefined)).toEqual({ correlations: false });
      expect(experimentalPanels(settings({ sectionCorrelations: true }) as never)).toEqual({
        correlations: true,
      });
      expect(experimentalPanels(settings({ efficiencyTrends: true }) as never)).toEqual({
        correlations: false,
      });
    });

    it('opens a year row on that calendar year', () => {
      expect(yearPeriod(2025)).toEqual({ kind: 'custom', from: '2025-01-01', to: '2025-12-31' });
    });

    it('offers heart rate, power and climbing columns only where an attempt carries them', () => {
      const row = (over: object) =>
        ({ avgHr: null, avgPower: null, elevationGain: 0, ...over }) as never;
      expect(extraAttemptColumns([row({}), row({})])).toEqual([]);
      expect(extraAttemptColumns([row({ avgHr: 140 }), row({ elevationGain: 12 })])).toEqual([
        'heartRate',
        'climb',
      ]);
      expect(extraAttemptColumns([row({ avgPower: 200 })])).toEqual(['power']);
    });
  });
});
