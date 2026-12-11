/**
 * Scenario: the Periods page names two ranges in its address and asks one read for both.
 *
 * Expected behaviour: with A a custom March, the default B is the 31 days before it, the same
 * dates last year is March of the year before, and a swap exchanges the two in the address. A
 * change mark shows only where the answer carries a trend and both ranges are fully on the phone.
 */

import { preset } from '../../../web/connect/period';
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
import { parse } from '../../../web/connect/router';
import type { Methods } from '../../../web/connect/schema';

type Answer = Methods['fitness.periods']['result'];

const TODAY = new Date(2026, 5, 15, 12);
const march: PeriodsChoices = {
  a: { kind: 'custom', from: '2026-03-01', to: '2026-03-31' },
  b: { kind: 'previous' },
};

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
