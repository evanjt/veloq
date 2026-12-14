import {
  boundsOf,
  daysOf,
  endOfTodayWall,
  periodChanges,
  periodQuery,
  preset,
  rangeDays,
  readPeriod,
  trailingDays,
  windowOf,
  PRESETS,
} from '../../../web/connect/period';
import { parse, queryValue } from '../../../web/connect/router';
import { feedQuery, readFeedQuery } from '../../../web/connect/table';
import {
  DEFAULT_A,
  comparisonScopes,
  periodsAsk,
  periodsChoices,
  periodsQuery,
  periodsSpans,
  swapChoices,
  trendMark,
  volumeRows,
  zoneRows,
  type PeriodsChoices,
} from '../../../web/connect/periods';
import type { Methods } from '../../../web/connect/schema';

const secs = (y: number, m: number, d: number, h = 0, min = 0, s = 0) =>
  Date.UTC(y, m, d, h, min, s) / 1000;

const get = (hash: string) => (key: string) => {
  return queryValue(parse(hash), key);
};

type Answer = Methods['fitness.periods']['result'];

const TODAY = new Date(2026, 5, 15, 12);

const march: PeriodsChoices = {
  a: { kind: 'custom', from: '2026-03-01', to: '2026-03-31' },
  b: { kind: 'previous' },
};

const totals = (count: number, duration = 0) => ({
  count,
  duration,
  distance: 0,
  climb: 0,
  load: 0,
});

const trend = { glyph: '▲', percent: 12.4, change: 3 };

const answer = (over: Partial<Answer> = {}): Answer => ({
  total: {
    current: totals(4, 7200),
    previous: totals(3, 3600),
    count: trend,
    duration: null,
    distance: null,
    climb: null,
    load: null,
  },
  families: [
    {
      family: 'ride',
      current: totals(4, 7200),
      previous: totals(0),
      count: null,
      duration: null,
      distance: null,
      climb: null,
      load: null,
    },
    {
      family: 'run',
      current: totals(0),
      previous: totals(3, 3600),
      count: null,
      duration: null,
      distance: null,
      climb: null,
      load: null,
    },
  ],
  currentCoverage: 'loaded',
  previousCoverage: 'loaded',
  currentForm: null,
  previousForm: null,
  ...over,
});

/**
 * Scenario: a page's time window is written in the hash as a preset or as two days.
 *
 * Expected behaviour: a custom range survives the hash and the feed's query, and its
 * bounds are the epoch seconds of those whole local days, both ends inclusive.
 */

describe('period', () => {
  const today = new Date(2026, 10, 12, 15, 30);

  it('reads two days as a custom period and bounds it by whole days', () => {
    const period = readPeriod(get('#/activities?from=2026-03-01&to=2026-03-31'));
    expect(period).toEqual({
      kind: 'custom',
      from: '2026-03-01',
      to: '2026-03-31',
    });
    expect(boundsOf(period, today)).toEqual({
      oldestTs: secs(2026, 2, 1),
      newestTs: secs(2026, 2, 31, 23, 59, 59),
    });
  });

  it('keeps a custom range in the feed query and writes it back unchanged', () => {
    const state = readFeedQuery(parse('#/activities?from=2026-03-01&to=2026-03-31'));
    expect(state.range).toEqual({
      kind: 'custom',
      from: '2026-03-01',
      to: '2026-03-31',
    });
    expect(feedQuery(state)).toEqual([
      ['from', '2026-03-01'],
      ['to', '2026-03-31'],
    ]);
  });

  it('round-trips every preset through the hash', () => {
    for (const id of PRESETS) {
      const period = { kind: 'preset', id } as const;
      expect(
        readPeriod(
          get(
            `#/activities?${periodQuery(period)
              .map(([k, v]) => `${k}=${v}`)
              .join('&')}`
          )
        )
      ).toEqual(period);
    }
  });

  vaultIt('swaps a reversed range and drops a day that is not a date', () => {
    expect(readPeriod(get('#/activities?from=2026-03-31&to=2026-03-01'))).toEqual({
      kind: 'custom',
      from: '2026-03-01',
      to: '2026-03-31',
    });
    expect(readPeriod(get('#/activities?from=2026-02-30&to=2026-03-01'))).toBeNull();
    expect(readPeriod(get('#/activities?from=2026-03-01'))).toBeNull();
    expect(readPeriod(get('#/activities?range=never'))).toBeNull();
  });

  it('names rolling windows that end today, and all time as no bound', () => {
    expect(boundsOf({ kind: 'preset', id: 'last7Days' }, today)).toEqual({
      oldestTs: secs(2026, 10, 6),
      newestTs: secs(2026, 10, 12, 23, 59, 59),
    });
    expect(boundsOf({ kind: 'preset', id: 'last6Months' }, today).oldestTs).toBe(secs(2026, 4, 13));
    expect(boundsOf({ kind: 'preset', id: 'allTime' }, today)).toEqual({
      oldestTs: null,
      newestTs: null,
    });
  });

  it('counts the days of a window for an ask that takes days', () => {
    expect(daysOf({ kind: 'preset', id: 'last30Days' }, today)).toBe(30);
    expect(daysOf({ kind: 'custom', from: '2026-03-01', to: '2026-03-31' }, today)).toBe(31);
    expect(daysOf({ kind: 'preset', id: 'allTime' }, today)).toBeNull();
  });

  vaultIt('names the last day of a window only when it ends before today', () => {
    expect(windowOf({ kind: 'custom', from: '2026-03-01', to: '2026-03-31' }, today)).toEqual({
      days: 31,
      endTs: secs(2026, 2, 31, 23, 59, 59),
    });
    expect(windowOf({ kind: 'custom', from: '2026-11-01', to: '2026-11-12' }, today)).toEqual({
      days: 12,
      endTs: null,
    });
    expect(
      windowOf({ kind: 'custom', from: '2026-11-01', to: '2027-01-01' }, today).endTs
    ).toBeNull();
    expect(windowOf({ kind: 'preset', id: 'lastYear' }, today)).toEqual({
      days: 365,
      endTs: secs(2025, 11, 31, 23, 59, 59),
    });
    expect(windowOf({ kind: 'preset', id: 'last30Days' }, today)).toEqual({
      days: 30,
      endTs: null,
    });
    expect(windowOf({ kind: 'preset', id: 'allTime' }, today)).toEqual({ days: 0, endTs: null });
    expect(windowOf(null, today)).toEqual({ days: 0, endTs: null });
  });

  it('counts the trailing days back to a period first day, and none for all time', () => {
    expect(trailingDays(preset('last30Days'), today)).toBe(30);
    expect(trailingDays({ kind: 'custom', from: '2026-11-01', to: '2026-11-05' }, today)).toBe(12);
    expect(trailingDays(preset('allTime'), today)).toBe(0);
    expect(trailingDays(null, today)).toBe(0);
    expect(rangeDays(preset('allTime'), today)).toBeGreaterThan(20 * 365);
    expect(rangeDays(preset('last7Days'), today)).toBe(7);
  });

  vaultIt('clears every period key before writing the new one, and none for the default', () => {
    const fallback = preset('last90Days');
    expect(
      periodChanges({ kind: 'custom', from: '2026-03-01', to: '2026-03-31' }, fallback)
    ).toEqual({
      range: null,
      from: '2026-03-01',
      to: '2026-03-31',
    });
    expect(periodChanges(preset('thisYear'), fallback)).toEqual({
      range: 'thisYear',
      from: null,
      to: null,
    });
    expect(periodChanges(fallback, fallback)).toEqual({ range: null, from: null, to: null });
  });
});

describe('connectPeriodsModel', () => {
  /**
   * Scenario: the Periods page names two ranges in its address and asks one read for both.
   *
   * Expected behaviour: with A a custom March, the default B is the 31 days before it, the same
   * dates last year is March of the year before, and a swap exchanges the two in the address. A
   * change mark shows only where the answer carries a trend and both ranges are fully on the phone.
   */

  describe('the two ranges', () => {
    it('defaults B to the period of the same length just before A', () => {
      expect(periodsSpans(march, TODAY)).toEqual({
        a: { from: '2026-03-01', to: '2026-03-31' },
        b: { from: '2026-01-29', to: '2026-02-28' },
      });
    });

    it('offers the same dates last year, and a custom range', () => {
      expect(periodsSpans({ ...march, b: { kind: 'lastYear' } }, TODAY).b).toEqual({
        from: '2025-03-01',
        to: '2025-03-31',
      });
      const custom = { kind: 'custom', from: '2025-09-01', to: '2025-09-07' } as const;
      expect(periodsSpans({ ...march, b: custom }, TODAY).b).toEqual({
        from: '2025-09-01',
        to: '2025-09-07',
      });
    });

    it('clamps a leap day to the end of February the year before', () => {
      const leap: PeriodsChoices = {
        a: { kind: 'custom', from: '2028-02-01', to: '2028-02-29' },
        b: { kind: 'lastYear' },
      };
      expect(periodsSpans(leap, TODAY).b).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    });

    it('has no second range for all time', () => {
      expect(periodsSpans({ a: preset('allTime'), b: { kind: 'previous' } }, TODAY)).toEqual({
        a: null,
        b: null,
      });
    });

    it('swaps the two in the address', () => {
      const swapped = swapChoices(march, TODAY);
      expect(swapped).toEqual({
        a: { kind: 'custom', from: '2026-01-29', to: '2026-02-28' },
        b: { kind: 'custom', from: '2026-03-01', to: '2026-03-31' },
      });
      const route = periodsQuery(parse('#/periods'), swapped!);
      expect(route.query).toEqual([
        ['from', '2026-01-29'],
        ['to', '2026-02-28'],
        ['vs', 'custom'],
        ['vsFrom', '2026-03-01'],
        ['vsTo', '2026-03-31'],
      ]);
      expect(periodsChoices(route)).toEqual(swapped);
      expect(swapChoices({ a: preset('allTime'), b: { kind: 'previous' } }, TODAY)).toBeNull();
    });
  });

  describe('the address', () => {
    it('leaves the defaults out and reads them back', () => {
      const plain = periodsQuery(parse('#/periods'), { a: DEFAULT_A, b: { kind: 'previous' } });
      expect(plain.query).toEqual([]);
      expect(periodsChoices(parse('#/periods'))).toEqual({ a: DEFAULT_A, b: { kind: 'previous' } });
      const last = periodsQuery(parse('#/periods'), {
        a: preset('last90Days'),
        b: { kind: 'lastYear' },
      });
      expect(last.query).toEqual([
        ['range', 'last90Days'],
        ['vs', 'lastYear'],
      ]);
      expect(periodsChoices(last).b).toEqual({ kind: 'lastYear' });
    });

    it('reads a custom B with a missing day as the default', () => {
      expect(periodsChoices(parse('#/periods?vs=custom&vsFrom=2025-01-01')).b).toEqual({
        kind: 'previous',
      });
    });
  });

  describe('the ask', () => {
    it('names both windows as whole days', () => {
      const ask = periodsAsk(periodsSpans(march, TODAY));
      expect(ask).toEqual({
        current: {
          startTs: Date.UTC(2026, 2, 1) / 1000,
          endTs: Date.UTC(2026, 2, 31, 23, 59, 59) / 1000,
        },
        previous: {
          startTs: Date.UTC(2026, 0, 29) / 1000,
          endTs: Date.UTC(2026, 1, 28, 23, 59, 59) / 1000,
        },
        sportFamilies: [],
      });
      expect(periodsAsk({ a: null, b: null })).toBeNull();
    });
  });

  describe('the comparison rows', () => {
    it('carries the answer`s trend and leaves a missing one unmarked', () => {
      const [total] = comparisonScopes(answer());
      const rows = Object.fromEntries(total!.rows.map((row) => [row.id, row]));
      expect(rows.count).toMatchObject({ a: 4, b: 3, mark: { glyph: '▲', percent: 12.4 } });
      expect(rows.duration).toMatchObject({ a: 7200, b: 3600, mark: null });
    });

    it('drops every mark and says why once when a range is not fully on the phone', () => {
      const held = comparisonScopes(answer({ previousCoverage: 'notFetched' }));
      expect(held.every((scope) => scope.rows.every((row) => row.mark === null))).toBe(true);
      expect(trendMark(trend, 'loaded', 'notFetched')).toBeNull();
      expect(trendMark(trend, 'loaded', 'loaded')).toEqual({ glyph: '▲', percent: 12.4 });
      expect(trendMark(null, 'loaded', 'loaded')).toBeNull();
    });

    it('gives a sport present in one range only a row with one figure', () => {
      const scopes = comparisonScopes(answer());
      const ride = scopes.find((scope) => scope.id === 'ride')!;
      const run = scopes.find((scope) => scope.id === 'run')!;
      expect(ride.rows[0]).toMatchObject({ id: 'count', a: 4, b: null });
      expect(run.rows[0]).toMatchObject({ id: 'count', a: null, b: 3 });
    });
  });

  describe('the paired panels', () => {
    const bucket = (seconds: number) => ({
      startDay: '2026-03-02',
      partial: false,
      cells: [],
      total: {
        count: 1,
        movingSeconds: seconds,
        metres: 0,
        climbMetres: 0,
        load: 0,
        loadlessCount: 0,
      },
    });

    it('pairs volume by week position, the longer range running on alone', () => {
      const rows = volumeRows(
        { buckets: [bucket(100), bucket(200), bucket(300)] },
        { buckets: [bucket(50)] }
      );
      expect(rows.map((row) => [row.week, row.a, row.b])).toEqual([
        [1, 100, 50],
        [2, 200, null],
        [3, 300, null],
      ]);
    });

    it('pairs the share of each zone and names it once', () => {
      const rows = zoneRows(
        { seconds: [10, 30], shares: [25, 75], names: ['Z1', 'Z2'] },
        { seconds: [], shares: [], names: [] }
      );
      expect(rows).toEqual([
        { name: 'Z1', a: 25, b: null },
        { name: 'Z2', a: 75, b: null },
      ]);
    });
  });
});

describe('the last second of today as the phone stamps it', () => {
  it('reads the local date and clock digits as UTC, at 23:59:59', () => {
    expect(endOfTodayWall(new Date(2026, 2, 5, 7, 41, 12))).toBe(secs(2026, 2, 5, 23, 59, 59));
    expect(endOfTodayWall(new Date(2026, 11, 31, 0, 0, 0))).toBe(secs(2026, 11, 31, 23, 59, 59));
  });
});
