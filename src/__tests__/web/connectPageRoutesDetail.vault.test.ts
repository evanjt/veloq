/**
 * Scenario: the routes and sections pages draw a selected row's performance
 * chart, attempts table and history from the phone's reads.
 *
 * Expected behaviour: chart points sit by date and speed inside the plot and
 * mark the best; attempts sort by the column pressed and reverse on a second press; history rows name the
 * activities their chips draw, oldest first.
 */

import {
  ATTEMPT_COLUMNS,
  attemptsOf,
  chartPointsOf,
  extraAttemptColumns,
  historyRowsOf,
  panelsOf,
  performanceAsk,
  pressedAttempts,
  yearPeriod,
  type Attempt,
  type Performance,
} from '../../../web/connect/routesDetail';
import { experimentalPanels } from '../../../web/connect/insights';

const attempt = (over: Partial<Attempt>): Attempt => ({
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

describe('the chart points', () => {
  it('places the earliest date at the left and the fastest speed at the top', () => {
    const points = chartPointsOf(
      [
        { activityId: 'a', activityName: 'A', activityDate: 100, speed: 4, isBest: false },
        { activityId: 'b', activityName: 'B', activityDate: 300, speed: 8, isBest: true },
      ],
      200,
      100
    );
    expect(points).toEqual([
      { id: 'a', name: 'A', x: 0, y: 100, best: false },
      { id: 'b', name: 'B', x: 200, y: 0, best: true },
    ]);
  });

  it('puts one point, or points of one speed, mid-plot rather than on an edge', () => {
    const [only] = chartPointsOf(
      [{ activityId: 'a', activityName: 'A', activityDate: 5, speed: 3, isBest: false }],
      200,
      100
    );
    expect(only).toMatchObject({ x: 100, y: 50 });
  });

  it('draws nothing for no points', () => {
    expect(chartPointsOf([], 200, 100)).toEqual([]);
  });

  it('skips a point whose speed is not a number', () => {
    const points = chartPointsOf(
      [
        { activityId: 'a', activityName: 'A', activityDate: 1, speed: NaN, isBest: false },
        { activityId: 'b', activityName: 'B', activityDate: 2, speed: 2, isBest: false },
      ],
      10,
      10
    );
    expect(points.map((p) => p.id)).toEqual(['b']);
  });
});

describe('the attempts table', () => {
  const rows = [
    attempt({ activityId: 'old', date: 100, movingTime: 500, speed: 6 }),
    attempt({ activityId: 'new', date: 300, movingTime: 700, speed: 4 }),
    attempt({ activityId: 'mid', date: 200, movingTime: 600, speed: 5 }),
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
      attempt({ activityId: 'late', date: 9, movingTime: 1 }),
      attempt({ activityId: 'early', date: 1, movingTime: 1 }),
    ];
    expect(ids(attemptsOf(tied, { column: 'time', descending: true }))).toEqual(['early', 'late']);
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
    ({ year: y, traversalCount: 3, activityCount: 2, forward, reverse: null, months: [] }) as never;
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
      { efficiency: false, correlations: false }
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
        efficiency: false,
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
          efficiency: false,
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
          familySize: 2,
          result: { mover: { r: 0.3, n: 20, low: 0.1, high: 0.5 } },
        },
        {
          direction: 'same',
          variable: 'hrv',
          familySize: 2,
          result: { mover: { r: -0.6, n: 20, low: -0.8, high: -0.2 } },
        },
        { direction: 'same', variable: 'sleep_secs', familySize: 2, result: { tooFew: { n: 2 } } },
        {
          direction: 'reverse',
          variable: 'ctl',
          familySize: 1,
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
    const off = panelsOf(read, 'forward', { efficiency: false, correlations: false });
    expect(off.movesWith).toBeNull();
    expect(off.efficiency).toBeNull();
    const on = panelsOf(read, 'forward', { efficiency: true, correlations: true });
    expect(on.movesWith?.map((row) => row.variable)).toEqual(['hrv', 'ctl']);
    expect(on.efficiency).toMatchObject({
      sportType: 'Run',
      direction: 'improving',
      effortCount: 12,
    });
  });

  it('gives no panel and no error for a read that carries nothing', () => {
    const empty = panelsOf(performance({}), 'forward', { efficiency: true, correlations: true });
    expect(empty).toEqual({ years: [], splits: [], movesWith: [], efficiency: null });
  });

  it('reads the experimental switches from the phone settings', () => {
    const settings = (features: object) => ({
      values: [{ key: 'veloq-experimental', value: JSON.stringify({ features }) }],
    });
    expect(experimentalPanels(undefined)).toEqual({ efficiency: false, correlations: false });
    expect(
      experimentalPanels(settings({ efficiencyTrends: true, sectionCorrelations: true }) as never)
    ).toEqual({ efficiency: true, correlations: true });
    expect(experimentalPanels(settings({ sectionCorrelations: true }) as never)).toEqual({
      efficiency: false,
      correlations: true,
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
