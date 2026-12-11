/**
 * Scenario: a page's time window is written in the hash as a preset or as two days.
 *
 * Expected behaviour: a custom range survives the hash and the feed's query, and its
 * bounds are the epoch seconds of those whole local days, both ends inclusive.
 */

import {
  boundsOf,
  daysOf,
  periodChanges,
  periodQuery,
  preset,
  rangeDays,
  readPeriod,
  trailingDays,
  windowOf,
  PRESETS,
} from '../../../web/connect/period';
import { strengthAsk } from '../../../web/connect/strengthView';
import { parse, queryValue } from '../../../web/connect/router';
import { feedQuery, readFeedQuery } from '../../../web/connect/table';

const secs = (y: number, m: number, d: number, h = 0, min = 0, s = 0) =>
  Date.UTC(y, m, d, h, min, s) / 1000;

const get = (hash: string) => (key: string) => {
  return queryValue(parse(hash), key);
};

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

  it('reads the strength screen as of the last day of a range that ended before today', () => {
    const now = secs(2026, 10, 12, 15, 30);
    expect(
      strengthAsk({ kind: 'custom', from: '2026-03-01', to: '2026-03-31' }, today, now)
    ).toEqual({
      nowWallSeconds: secs(2026, 2, 31, 23, 59, 59),
      periodDays: 31,
    });
    expect(strengthAsk({ kind: 'preset', id: 'last30Days' }, today, now)).toEqual({
      nowWallSeconds: now,
      periodDays: 30,
    });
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
