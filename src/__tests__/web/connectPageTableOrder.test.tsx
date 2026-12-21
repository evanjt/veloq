/**
 * Scenario: a table's order is chosen by a column head and a reload finds it in
 * the hash beside the page's other query keys.
 *
 * Expected behaviour: each table keeps its own key; the default is not written;
 * other keys are kept; a row without a value stays last in both directions;
 * the months and record tables show the order the hash holds, and a head click
 * writes the next one.
 */

import { parse, write, type Route } from '../../../web/connect/router';
import {
  nextOrder,
  orderRows,
  readTableOrder,
  sortProp,
  writeTableOrder,
} from '../../../web/connect/tableOrder';

const COLUMNS = ['count', 'load'] as const;
const DEFAULT = { column: 'count', descending: true } as const;
const base: Route = { screen: 'fitness', id: null, query: [['sport', 'Run']] };

describe('table order in the hash', () => {
  it('restores each table order from the hash after a reload', () => {
    const written = writeTableOrder(base, 'months', { column: 'load', descending: false }, DEFAULT);
    const again = writeTableOrder(
      written,
      'efforts',
      { column: 'count', descending: false },
      DEFAULT
    );
    const route = parse(write(again));
    expect(readTableOrder(route, 'months', COLUMNS, DEFAULT)).toEqual({
      column: 'load',
      descending: false,
    });
    expect(readTableOrder(route, 'efforts', COLUMNS, DEFAULT)).toEqual({
      column: 'count',
      descending: false,
    });
    expect(route.query).toContainEqual(['sport', 'Run']);
  });

  it('flips the same column and starts another in its own first direction', () => {
    expect(nextOrder(DEFAULT, 'count', false)).toEqual({ column: 'count', descending: false });
    expect(nextOrder(DEFAULT, 'load', false)).toEqual({ column: 'load', descending: false });
    expect(nextOrder(DEFAULT, 'load', true)).toEqual({ column: 'load', descending: true });
    expect(sortProp({ column: 'load', descending: true })).toEqual({
      key: 'load',
      direction: 'desc',
    });
  });

  it('keeps rows without a value last in both directions and ties in input order', () => {
    const rows = [
      { id: 'a', v: 2 },
      { id: 'b', v: null },
      { id: 'c', v: 2 },
      { id: 'd', v: 5 },
    ];
    const value = (row: (typeof rows)[number]) => row.v;
    const asc = orderRows(rows, { column: 'v', descending: false }, value).map((r) => r.id);
    const desc = orderRows(rows, { column: 'v', descending: true }, value).map((r) => r.id);
    expect(asc).toEqual(['a', 'c', 'd', 'b']);
    expect(desc).toEqual(['d', 'a', 'c', 'b']);
  });
});
