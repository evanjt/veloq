/**
 * Scenario: a compare address names ids, an axis and several streams; the engine answers one grid.
 *
 * Expected behaviour: the address round-trips the chosen streams and the axis, the ask names each
 * stream once, and the answer is placed lane by lane with gaps kept as gaps.
 */

import {
  compareLanes,
  compareSeriesAsk,
  compareSet,
  compareViewQuery,
  gridPoints,
  readCompareView,
  steppedLit,
} from '../../../web/connect/compare';
import { parse, queryValue } from '../../../web/connect/router';
import { singles } from '../__shared__/connectDemoBase';

describe('the compare view in the address', () => {
  it('round-trips three lanes and the distance axis, and asks for each stream once', () => {
    const route = parse('#/compare?ids=a,b,c&series=cadence,heartrate,watts,watts,bogus');
    const view = readCompareView(queryValue(route, 'axis'), queryValue(route, 'series'));
    expect(view.axis).toBe('distance');
    expect(view.series).toEqual(['heartrate', 'watts', 'cadence']);
    expect(compareViewQuery(view)).toMatchObject({ axis: null, series: 'heartrate,watts,cadence' });
    const ask = compareSeriesAsk(['a', 'b', 'c'], view, 700);
    expect(ask).toEqual({
      ids: ['a', 'b', 'c'],
      axis: 'distance',
      types: ['heartrate', 'watts', 'cadence'],
      points: 700,
    });
  });

  vaultIt('holds every stream when the address names none and writes none back', () => {
    const view = readCompareView('time', null);
    expect(view.series).toEqual(['velocity', 'heartrate', 'watts', 'cadence', 'altitude']);
    expect(compareViewQuery(view)).toMatchObject({ axis: 'time', series: null });
  });

  vaultIt('sizes the grid to the chart width in steps and caps it', () => {
    expect(gridPoints(1440)).toBe(1500);
    expect(gridPoints(1441)).toBe(1500);
    expect(gridPoints(9000)).toBe(2000);
    expect(gridPoints(0)).toBe(100);
  });
});

describe('compareLanes', () => {
  const set = compareSet(['a', 'b']);
  const answer = {
    xs: singles([0, 1, 2, 3]),
    activities: [
      {
        id: 'a',
        lines: [
          { series: 'heartrate', values: singles([100, NaN, 120, 130]) },
          { series: 'watts', values: singles([NaN, NaN, NaN, NaN]) },
        ],
      },
      {
        id: 'b',
        lines: [
          { series: 'heartrate', values: singles([NaN, NaN, NaN, NaN]) },
          { series: 'watts', values: singles([NaN, NaN, NaN, NaN]) },
        ],
      },
    ],
  } as never;

  it('keeps a gap as NaN, drops a lane nobody has and names who lacks a drawn lane', () => {
    const placed = compareLanes(answer, set, ['heartrate', 'watts']);
    expect(placed.xs).toEqual([0, 1, 2, 3]);
    expect(placed.lanes.map((lane) => lane.series)).toEqual(['heartrate']);
    const [first, second] = placed.lanes[0]!.activities;
    expect(first?.values.map((v) => (Number.isNaN(v) ? null : v))).toEqual([100, null, 120, 130]);
    expect(first?.colour).toBe(set[0]?.colour);
    expect(second?.colour).toBe(set[1]?.colour);
    expect(placed.missing).toEqual({ b: ['heartrate'] });
  });

  vaultIt('is empty when the grid is', () => {
    const placed = compareLanes({ xs: '', activities: [] } as never, set, ['watts']);
    expect(placed).toEqual({ xs: [], lanes: [], missing: {} });
  });
});

describe('steppedLit', () => {
  it('steps through the ids, wrapping, and starts at an end', () => {
    const ids = ['a', 'b', 'c'];
    expect(steppedLit(ids, null, 1)).toBe('a');
    expect(steppedLit(ids, null, -1)).toBe('c');
    expect(steppedLit(ids, 'a', 1)).toBe('b');
    expect(steppedLit(ids, 'c', 1)).toBe('a');
    expect(steppedLit(ids, 'a', -1)).toBe('c');
    expect(steppedLit([], null, 1)).toBeNull();
  });
});
