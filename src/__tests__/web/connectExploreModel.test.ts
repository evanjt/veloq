/**
 * Scenario: the Explore page puts one per-activity figure against another across a range.
 *
 * Expected behaviour: the address round-trips the pair, the ask names it, a row lacking either
 * figure draws no point and is counted, a box lists the points inside it, and a selection past
 * ten offers Open in Activities while Compare says it takes ten.
 */

import {
  boxSelection,
  decodePoints,
  exploreAsk,
  exploreChoices,
  exploreQuery,
  selectionActions,
  sortRows,
  type ExploreChoices,
} from '../../../web/connect/explore';
import { preset } from '../../../web/connect/period';
import { parse } from '../../../web/connect/router';
import type { Methods } from '../../../web/connect/schema';

type Answer = Methods['fitness.activities']['result'];

const floats = (values: number[]): string => {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  values.forEach((value, at) => view.setFloat64(at * 8, value, true));
  return btoa(String.fromCharCode(...bytes));
};

const NAN = Number.NaN;

function answer(rows: { id: string; distance: number; load: number; family?: string }[]): Answer {
  const column = (pick: (row: (typeof rows)[number]) => number) => floats(rows.map(pick));
  return {
    ids: rows.map((row) => row.id),
    names: rows.map((row) => `Name ${row.id}`),
    startDateLocal: rows.map((_, at) => `2026-03-${String(10 + at).padStart(2, '0')}T07:00:00`),
    sports: rows.map(() => 'Ride'),
    families: rows.map((row) => row.family ?? 'ride'),
    distance: column((row) => row.distance),
    movingTime: column(() => 3600),
    climb: column(() => NAN),
    load: column((row) => row.load),
    averageHeartRate: column(() => NAN),
    maxHeartRate: column(() => NAN),
    averagePower: column(() => NAN),
    normalisedPower: column(() => NAN),
    intensity: column(() => NAN),
    efficiencyFactor: column(() => NAN),
    decoupling: column(() => NAN),
    averageSpeed: column(() => NAN),
    calories: column(() => NAN),
    matchedCount: rows.length,
    trend: { slope: 2, intercept: 1, spread: 3, rows: rows.length },
  };
}

describe('explore address', () => {
  it('round-trips the pair, the period and the families', () => {
    const choices: ExploreChoices = {
      x: 'climb',
      y: 'averagePower',
      period: preset('last12Months'),
      families: ['run', 'ride'],
    };
    const route = exploreQuery(parse('#/explore'), choices);
    expect(
      exploreChoices(parse(`#/explore?${new URLSearchParams(route.query).toString()}`))
    ).toEqual(choices);
  });

  it('leaves the defaults out of the address and reads them back from none', () => {
    const defaults = exploreChoices(parse('#/explore'));
    expect(exploreQuery(parse('#/explore'), defaults).query).toEqual([]);
  });

  vaultIt('never reads the same figure on both axes', () => {
    const read = exploreChoices(parse('#/explore?x=load&y=load'));
    expect(read.y).not.toBe(read.x);
  });

  it('reads the date as x', () => {
    expect(exploreChoices(parse('#/explore?x=date&y=load')).x).toBe('date');
  });
});

describe('explore ask', () => {
  const now = new Date(2026, 5, 15, 9, 0, 0);

  vaultIt('names the pair and the families', () => {
    const ask = exploreAsk(
      { x: 'distance', y: 'load', period: preset('last30Days'), families: ['run'] },
      now
    );
    expect(ask.pair).toEqual({ x: 'distance', y: 'load' });
    expect(ask.sportFamilies).toEqual(['run']);
    expect(ask.endTs).toBeGreaterThan(ask.startTs);
  });

  vaultIt('names no pair with the date as x', () => {
    const ask = exploreAsk(
      { x: 'date', y: 'load', period: preset('last30Days'), families: [] },
      now
    );
    expect(ask.pair).toBeNull();
  });
});

describe('explore points', () => {
  it('places a point at the answer values and counts a row with no pair', () => {
    const { points, noPair } = decodePoints(
      answer([
        { id: 'a', distance: 10_000, load: 50 },
        { id: 'b', distance: NAN, load: 40 },
        { id: 'c', distance: 20_000, load: NAN },
        { id: 'd', distance: 30_000, load: 90, family: 'run' },
      ]),
      'distance',
      'load'
    );
    expect(points.map((p) => [p.id, p.x, p.y, p.family])).toEqual([
      ['a', 10_000, 50, 'ride'],
      ['d', 30_000, 90, 'run'],
    ]);
    expect(noPair).toBe(2);
  });

  it('puts the date on x as a time', () => {
    const { points } = decodePoints(answer([{ id: 'a', distance: 1, load: 5 }]), 'date', 'load');
    expect(points[0]?.x).toBe(Date.UTC(2026, 2, 10, 7, 0, 0));
  });

  it('lists the rows inside a box, and only those', () => {
    const { points } = decodePoints(
      answer([
        { id: 'a', distance: 1, load: 1 },
        { id: 'b', distance: 2, load: 2 },
        { id: 'c', distance: 3, load: 3 },
        { id: 'd', distance: 9, load: 9 },
      ]),
      'distance',
      'load'
    );
    expect(boxSelection(points, { x0: 3, x1: 0, y0: 3.5, y1: 0 })).toEqual(['a', 'b', 'c']);
    expect(boxSelection(points, { x0: 20, x1: 30, y0: 20, y1: 30 })).toEqual([]);
  });

  it('sorts rows by a column in either direction', () => {
    const { points } = decodePoints(
      answer([
        { id: 'a', distance: 5, load: 1 },
        { id: 'b', distance: 1, load: 2 },
      ]),
      'distance',
      'load'
    );
    expect(sortRows(points, 'x', 'asc').map((p) => p.id)).toEqual(['b', 'a']);
    expect(sortRows(points, 'x', 'desc').map((p) => p.id)).toEqual(['a', 'b']);
  });
});

describe('explore selection', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, at) => `act-${at}`);

  it('offers Compare for two to ten', () => {
    expect(selectionActions(ids(1)).compare).toBeNull();
    expect(selectionActions(ids(2)).compare).toMatch(/^#\/compare\?ids=/);
    expect(selectionActions(ids(10)).compare).not.toBeNull();
  });

  vaultIt('offers Open in Activities past ten and says Compare takes ten', () => {
    const actions = selectionActions(ids(12));
    expect(actions.compare).toBeNull();
    expect(actions.compareLimit).toBe(10);
    expect(actions.activities).toMatch(/^#\/activities\?ids=/);
    expect(actions.activities?.split('=')[1]?.split(',')).toHaveLength(12);
  });

  vaultIt('offers nothing for an empty selection', () => {
    expect(selectionActions([])).toEqual({ compare: null, compareLimit: null, activities: null });
  });
});
