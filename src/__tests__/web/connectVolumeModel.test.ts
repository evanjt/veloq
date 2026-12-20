/**
 * Scenario: the Volume page asks for totals by week, month or year over a range and draws the
 * answer's figures.
 *
 * Expected behaviour: the address round-trips the choices, the ask names the window, the bucket
 * and the families (a custom range that ended in the past names its own last second), a bucket
 * maps to the days a click on it lists, and the rows, stacks and running lines are the answer's
 * figures placed, with a bucket that has not ended marked unfinished.
 */

import { preset } from '../../../web/connect/period';
import { parse } from '../../../web/connect/router';
import type { Methods } from '../../../web/connect/schema';
import {
  bucketFeedAsk,
  bucketRange,
  measureValue,
  runningLines,
  sortRows,
  stackSeries,
  volumeAsk,
  volumeChoices,
  volumeQuery,
  volumeRows,
  type VolumeChoices,
} from '../../../web/connect/volume';

type Answer = Methods['fitness.totals']['result'];
type Figures = Answer['buckets'][number]['total'];

const figures = (over: Partial<Figures> = {}): Figures => ({
  count: 0,
  movingSeconds: 0,
  metres: 0,
  climbMetres: 0,
  load: 0,
  loadlessCount: 0,
  ...over,
});

const choices = (over: Partial<VolumeChoices> = {}): VolumeChoices => ({
  bucket: 'month',
  measure: 'time',
  view: 'bars',
  period: preset('last12Months'),
  families: [],
  ...over,
});

const NOON = new Date(2026, 11, 11, 12, 0, 0);

const answer: Answer = {
  coverage: 'loaded',
  cumulative: [],
  buckets: [
    {
      startDay: '2026-10-01',
      partial: false,
      cells: [
        { family: 'ride', figures: figures({ count: 3, movingSeconds: 10_800, metres: 90_000 }) },
        { family: 'run', figures: figures({ count: 2, movingSeconds: 3_600, metres: 10_000 }) },
      ],
      total: figures({
        count: 5,
        movingSeconds: 14_400,
        metres: 100_000,
        climbMetres: 800,
        load: 300,
        loadlessCount: 1,
      }),
    },
    {
      startDay: '2026-11-01',
      partial: false,
      cells: [],
      total: figures(),
    },
    {
      startDay: '2026-12-01',
      partial: true,
      cells: [{ family: 'run', figures: figures({ count: 1, movingSeconds: 1_800 }) }],
      total: figures({ count: 1, movingSeconds: 1_800 }),
    },
  ],
};

describe('the Volume address', () => {
  it('round-trips the choices and leaves the defaults out', () => {
    const chosen = choices({
      bucket: 'week',
      measure: 'distance',
      view: 'cumulative',
      period: { kind: 'custom', from: '2025-01-01', to: '2026-03-31' },
      families: ['ride', 'run'],
    });
    const route = volumeQuery(parse('#/volume'), chosen);
    expect(volumeChoices(route)).toEqual(chosen);
    expect(volumeQuery(parse('#/volume'), choices()).query).toEqual([]);
  });

  it('reads an unknown bucket, measure or view as the default', () => {
    expect(volumeChoices(parse('#/volume?bucket=decade&measure=joy&view=pie'))).toEqual(choices());
  });
});

describe('the ask', () => {
  it('names the last twelve months by month and the chosen families', () => {
    const ask = volumeAsk(choices({ families: ['run'] }), NOON);
    expect(ask).toEqual({
      startTs: Date.UTC(2025, 11, 12) / 1000,
      endTs: Date.UTC(2026, 11, 11, 23, 59, 59) / 1000,
      bucket: 'month',
      sportFamilies: ['run'],
    });
  });

  it('names the last second of a custom range that ended last March', () => {
    const ask = volumeAsk(
      choices({ bucket: 'year', period: { kind: 'custom', from: '2025-01-01', to: '2026-03-31' } }),
      NOON
    );
    expect(ask.startTs).toBe(Date.UTC(2025, 0, 1) / 1000);
    expect(ask.endTs).toBe(Date.UTC(2026, 2, 31, 23, 59, 59) / 1000);
    expect(ask.bucket).toBe('year');
  });

  it('reads all time from the first activity of the library to the end of today', () => {
    const ask = volumeAsk(choices({ period: preset('allTime') }), NOON);
    expect(ask.startTs).toBeNull();
    expect(ask.endTs).toBe(Date.UTC(2026, 11, 11, 23, 59, 59) / 1000);
  });
});

describe('a bucket opened', () => {
  const ask = volumeAsk(choices(), NOON);

  it('spans the days of a month, a week and a year', () => {
    const wide = { startTs: 0, endTs: Date.UTC(2030, 0, 1) / 1000 };
    expect(bucketRange('2026-02-01', 'month', wide)).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
    expect(bucketRange('2026-03-02', 'week', wide)).toEqual({
      from: '2026-03-02',
      to: '2026-03-08',
    });
    expect(bucketRange('2026-01-01', 'year', wide)).toEqual({
      from: '2026-01-01',
      to: '2026-12-31',
    });
  });

  it('keeps to the window, so the list holds what the bucket counted', () => {
    expect(bucketRange('2025-12-01', 'month', ask)).toEqual({
      from: '2025-12-12',
      to: '2025-12-31',
    });
    expect(bucketRange('2026-12-01', 'month', ask)).toEqual({
      from: '2026-12-01',
      to: '2026-12-11',
    });
  });

  it('keeps the whole bucket when the read is all time', () => {
    const allTime = { startTs: null, endTs: Date.UTC(2026, 11, 11, 23, 59, 59) / 1000 };
    expect(bucketRange('2026-02-01', 'month', allTime)).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
  });

  it('asks the feed for those days and families, first page', () => {
    const feed = bucketFeedAsk({ from: '2026-10-01', to: '2026-10-31' }, ['ride']);
    expect(feed).toMatchObject({
      offset: 0,
      needle: '',
      sportFamilies: ['ride'],
      oldestTs: Date.UTC(2026, 9, 1) / 1000,
      newestTs: Date.UTC(2026, 9, 31, 23, 59, 59) / 1000,
    });
  });
});

describe('the figures placed', () => {
  it('picks the measure out of a bucket total without adding anything', () => {
    const total = answer.buckets[0]!.total;
    expect(measureValue(total, 'time')).toBe(14_400);
    expect(measureValue(total, 'distance')).toBe(100_000);
    expect(measureValue(total, 'climb')).toBe(800);
    expect(measureValue(total, 'load')).toBe(300);
    expect(measureValue(total, 'count')).toBe(5);
  });

  it('stacks each family the answer names, in its order, with a zero where a bucket has none', () => {
    const stack = stackSeries(answer, 'time');
    expect(stack.map((s) => s.family)).toEqual(['ride', 'run']);
    expect(stack[0]!.values).toEqual([10_800, 0, 0]);
    expect(stack[1]!.values).toEqual([3_600, 0, 1_800]);
  });

  it('makes a row a bucket with the answer’s total, its cells and whether it has ended', () => {
    const rows = volumeRows(answer);
    expect(rows.map((r) => [r.day, r.partial, r.total.count])).toEqual([
      ['2026-10-01', false, 5],
      ['2026-11-01', false, 0],
      ['2026-12-01', true, 1],
    ]);
    expect(rows[0]!.cells.get('ride')?.movingSeconds).toBe(10_800);
    expect(rows[1]!.cells.size).toBe(0);
  });

  it('sorts rows by a column, a tie keeping the answer’s order', () => {
    const rows = volumeRows(answer);
    expect(sortRows(rows, 'time', 'desc').map((r) => r.day)).toEqual([
      '2026-10-01',
      '2026-12-01',
      '2026-11-01',
    ]);
    expect(sortRows(rows, 'date', 'desc').map((r) => r.day)[0]).toBe('2026-12-01');
    expect(sortRows(rows, 'count', 'asc').map((r) => r.day)).toEqual([
      '2026-11-01',
      '2026-12-01',
      '2026-10-01',
    ]);
  });

  it('holds each year’s running total between its days and ends the line at its last day', () => {
    const lines = runningLines(
      [
        {
          year: 2025,
          days: [
            { dayOfYear: 2, figures: figures({ movingSeconds: 3_600 }) },
            { dayOfYear: 4, figures: figures({ movingSeconds: 7_200 }) },
          ],
        },
        { year: 2026, days: [{ dayOfYear: 3, figures: figures({ movingSeconds: 1_800 }) }] },
      ],
      'time'
    );
    expect(lines.days).toEqual([2, 3, 4]);
    expect(lines.years).toEqual([
      { year: 2025, values: [3_600, 3_600, 7_200] },
      { year: 2026, values: [0, 1_800, null] },
    ]);
  });

  it('has no line for an answer with no years', () => {
    expect(runningLines([], 'time')).toEqual({ days: [], years: [] });
  });
});
