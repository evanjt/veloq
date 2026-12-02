/**
 * Scenario: several rows of a table are selected to compare side by side.
 *
 * Expected behaviour: shift-click extends a contiguous range, ctrl-click
 * toggles one row, a fifth selection drops the oldest and reports it, the
 * selection round-trips through the hash, and the compare rows mark the best
 * value, leaving a cell blank where a column has no value rather than
 * marking a missing value as best.
 */

import {
  MAX_COMPARED,
  compareRows,
  compareColour,
  compareSeries,
  cardOfRecord,
  compareHref,
  compareGrid,
  compareOverflow,
  readElapsed,
  compareSet,
  compareTracks,
  passTableRows,
  readIds,
  select,
  writeIds,
} from '../../../web/connect/compare';
import { COMPARE_TOKENS, compareColours } from '../../../web/connect/charts/colours';
import type { ChartData } from '../../../web/connect/chart';
import { feedQuery, readFeedQuery } from '../../../web/connect/table';
import { parse, queryValue, write } from '../../../web/connect/router';

const order = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];
const none = { ids: [] as string[], anchor: null as string | null };

describe('select', () => {
  it('extends a contiguous range from the anchor in either direction', () => {
    expect(select({ ids: [], anchor: 'b' }, order, 'd', 'range').ids).toEqual(['b', 'c', 'd']);
    expect(select({ ids: [], anchor: 'd' }, order, 'b', 'range').ids).toEqual(['d', 'c', 'b']);
  });

  it('keeps the ten nearest the target when a range is longer than ten', () => {
    const next = select({ ids: [], anchor: 'a' }, order, 'l', 'range');
    expect(next.ids).toEqual(['c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l']);
    expect(next.dropped).toEqual(['a', 'b']);
  });

  it('treats a range with no anchor as the clicked row alone', () => {
    expect(select(none, order, 'c', 'range').ids).toEqual(['c']);
  });

  it('toggles one row on and off, starting from the anchor', () => {
    const on = select({ ids: [], anchor: 'a' }, order, 'c', 'toggle');
    expect(on.ids).toEqual(['a', 'c']);
    expect(select(on, order, 'c', 'toggle').ids).toEqual(['a']);
  });

  it('drops the oldest when an eleventh is added and says which', () => {
    const ten = { ids: order.slice(0, 10), anchor: 'a' };
    const next = select(ten, order, 'k', 'toggle');
    expect(next.ids).toEqual(order.slice(1, 11));
    expect(next.dropped).toEqual(['a']);
    expect(next.ids).toHaveLength(MAX_COMPARED);
  });

  it('a plain click selects that row alone', () => {
    expect(select({ ids: ['a', 'b'], anchor: 'a' }, order, 'e', 'single').ids).toEqual(['e']);
  });
});

describe('the hash', () => {
  it('round-trips ids, including ones with a comma or a slash', () => {
    const ids = ['i1', 'x,y', 'a/b', 'demo 3'];
    expect(readIds(writeIds(ids))).toEqual(ids);
    const hash = write({
      screen: 'feed',
      id: null,
      query: feedQuery({
        range: null,
        families: [],
        sort: null,
        id: 'i1',
        ids,
        search: '',
        minDistance: null,
        maxDistance: null,
        minMovingTime: null,
        maxMovingTime: null,
      }),
    });
    expect(readFeedQuery(parse(hash)).ids).toEqual(ids);
    expect(readFeedQuery(parse(hash)).id).toBe('i1');
  });

  it('writes no ids for fewer than two, and reads at most ten', () => {
    expect(writeIds(['a'])).toBeNull();
    expect(readIds(order.join(','))).toEqual(order.slice(0, 10));
    expect(readIds(null)).toEqual([]);
    expect(readIds('a,,a,b')).toEqual(['a', 'b']);
  });
});

describe('compareRows', () => {
  const cards = [
    { id: 'a', name: 'A', distance: 40000, movingTime: 3600, avgHr: 150 },
    { id: 'b', name: 'B', distance: 50000, movingTime: 3000, avgHr: null },
    { id: 'c', name: 'C', distance: 50000, movingTime: null, avgHr: null },
  ];

  it('marks the best value, every tie, and blanks a missing value', () => {
    const rows = compareRows(cards, {});
    const distance = rows.find((r) => r.label === 'connectPage.facts.distance');
    expect(distance?.cells.map((c) => c.best)).toEqual([false, true, true]);
    const time = rows.find((r) => r.label === 'connectPage.facts.movingTime');
    expect(time?.cells.map((c) => c.text)).toEqual(['1 h 00 min', '50 min', null]);
    expect(time?.cells.map((c) => c.best)).toEqual([false, true, false]);
  });

  it('marks nothing when only one column has a value', () => {
    const hr = compareRows(cards, {}).find((r) => r.label === 'connectPage.facts.averageHr');
    expect(hr?.cells.map((c) => c.best)).toEqual([false, false, false]);
    expect(hr?.cells[0]?.text).toBe('150 bpm');
  });

  it('adds elapsed time and the delta to the best for a pass', () => {
    const rows = compareRows(cards, {}, { a: { elapsed: 120 }, b: { elapsed: 100 }, c: {} });
    const elapsed = rows.find((r) => r.label === 'connectPage.facts.elapsedTime');
    expect(elapsed?.cells.map((c) => c.best)).toEqual([false, true, false]);
    const delta = rows.find((r) => r.label === 'connectPage.compare.deltaToBest');
    expect(delta?.cells.map((c) => c.text)).toEqual(['+0:20', '0:00', null]);
  });
});

describe('compareColour', () => {
  it('gives each selected column its own colour', () => {
    const colours = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(compareColour);
    expect(new Set(colours).size).toBe(10);
  });

  it('draws each of the ten classes in a distinct token with a distinct light and dark value', () => {
    const classes = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(compareColour);
    expect(new Set(classes.map((line) => COMPARE_TOKENS[line])).size).toBe(10);
    for (const tone of ['light', 'dark'] as const) {
      const values = compareColours(tone);
      expect(new Set(classes.map((line) => values[line])).size).toBe(10);
    }
  });
});

describe('a compared set across the pass table, the chart and the map slot', () => {
  const passes = [
    { id: 'p1', elapsed: 300 },
    { id: 'p2', elapsed: 280 },
    { id: 'p3', elapsed: 310 },
    { id: 'p4', elapsed: 295 },
  ];
  const stream = (base: number): ChartData => ({
    time: [0, 1, 2],
    distance: [0, 10, 20],
    series: { watts: [base, base + 1, base + 2] },
  });

  it('marks the selected pass rows with their colours, in selection order', () => {
    const set = compareSet(['p3', 'p1', 'p2']);
    const rows = passTableRows(passes, set);
    expect(rows.filter((r) => r.colour).map((r) => r.id)).toEqual(['p1', 'p2', 'p3']);
    expect(rows.find((r) => r.id === 'p4')?.colour).toBeNull();
    expect(set.map((s) => s.id)).toEqual(['p3', 'p1', 'p2']);
    expect(new Set(set.map((s) => s.colour)).size).toBe(3);
  });

  it('lists a chart series per compared id in the same order and colours', () => {
    const set = compareSet(['p3', 'p1', 'p2']);
    const series = compareSeries(set, { p1: stream(1), p2: null, p3: stream(3) }, 'watts');
    expect(series.map((s) => s.id)).toEqual(['p3', 'p1']);
    expect(series.map((s) => s.colour)).toEqual([set[0]?.colour, set[1]?.colour]);
  });

  it('hands the map slot every track with the colour its chart line has', () => {
    const set = compareSet(['p2', 'p4']);
    const tracks = compareTracks(set, { p2: [[1, 2]], p4: [] });
    expect(tracks).toEqual([{ id: 'p2', colour: set[0]?.colour, points: [[1, 2]] }]);
  });

  it('keeps ten with distinct colours, drops the eleventh and names it', () => {
    const eleven = order.slice(0, 11);
    const set = compareSet(eleven);
    expect(set.map((entry) => entry.id)).toEqual(order.slice(0, 10));
    expect(new Set(set.map((entry) => entry.colour)).size).toBe(10);
    expect(compareOverflow(eleven)).toEqual(['k']);
    expect(compareOverflow(order.slice(0, 10))).toEqual([]);
  });

  it('keeps none for a single selection', () => {
    expect(compareSet(['a'])).toEqual([]);
    expect(passTableRows(passes, [])).toHaveLength(4);
  });

  it('feeds the pass elapsed times to the compare rows', () => {
    const cards = [{ id: 'p1' }, { id: 'p2' }] as never;
    const rows = compareRows(cards, {}, { p1: passes[0], p2: passes[1] });
    expect(
      rows.find((r) => r.label === 'connectPage.compare.deltaToBest')?.cells.map((c) => c.text)
    ).toEqual(['+0:20', '0:00']);
  });
});

describe('compareGrid', () => {
  const data = (time: number[], watts: number[]): ChartData => ({
    time,
    distance: time,
    series: { watts },
  });

  it('puts every line on one grid, null where a shorter line has ended', () => {
    const lines = compareSeries(
      compareSet(['a', 'b']),
      { a: data([0, 10], [100, 200]), b: data([0, 20], [100, 300]) },
      'watts'
    );
    const grid = compareGrid(lines, 'time', 'watts', 3);
    expect(grid.xs).toEqual([0, 10, 20]);
    expect(grid.lines.map((line) => line.values)).toEqual([
      [100, 200, null],
      [100, 200, 300],
    ]);
  });

  it('breaks at a gap and is empty with no finite value', () => {
    const lines = compareSeries(
      compareSet(['a', 'b']),
      { a: data([0, 1, 2, 3], [1, NaN, 2, 3]), b: data([0, 1], [NaN, NaN]) },
      'watts'
    );
    const grid = compareGrid(lines, 'time', 'watts', 4);
    expect(grid.lines[0]?.values).toEqual([1, null, 2, 3]);
    expect(grid.lines[1]?.values).toEqual([null, null, null, null]);
    expect(compareGrid([], 'time', 'watts')).toEqual({ xs: [], lines: [] });
  });
});

describe('compare address', () => {
  it('writes ids and elapsed seconds that read back, and nothing for one id', () => {
    const href = compareHref(['x', 'y', 'z'], [300, null, 310]) as string;
    const route = parse(href);
    expect(route.screen).toBe('compare');
    expect(readIds(queryValue(route, 'ids'))).toEqual(['x', 'y', 'z']);
    expect(readElapsed(queryValue(route, 'elapsed'), 3)).toEqual([300, null, 310]);
    expect(compareHref(['x'])).toBeNull();
    expect(compareHref(['x', 'y'])).toBe('#/compare?ids=x,y');
  });

  it('keeps ten ids in the address', () => {
    const ten = order.slice(0, 10);
    expect(readIds(queryValue(parse(compareHref(order) as string), 'ids'))).toEqual(ten);
  });
});

describe('cardOfRecord', () => {
  it('names an unnamed record by its id', () => {
    const card = cardOfRecord({
      id: 'i9',
      name: ' ',
      distance: 1,
      movingTime: 2,
      elevationGain: 3,
      avgHr: null,
      avgPower: null,
      trainingLoad: null,
    });
    expect(card.name).toBe('i9');
  });
});
