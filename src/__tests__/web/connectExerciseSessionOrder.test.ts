/**
 * Scenario: an exercise's sessions are ordered by a column head and the order sits in the address.
 *
 * Expected behaviour: the table opens newest first; date, best set and one-rep max are the
 * sortable columns, each opening largest first; a session with no value stays last either way.
 */

import {
  SESSION_COLUMNS,
  SESSION_DEFAULT,
  sessionFirstDescending,
  sessionValue,
} from '../../../web/connect/strengthView';
import { nextOrder, orderRows } from '../../../web/connect/tableOrder';

const session = (activityId: string, date: number, weight: number | null, max: number | null) =>
  ({
    activityId,
    activityName: activityId,
    date,
    bestSet: { weight, repetitions: 5 },
    estimatedOneRepMax: max,
  }) as never;

const SESSIONS = [
  session('a', 300, 60, 80),
  session('b', 200, 80, null),
  session('c', 100, 70, 90),
];

const ids = (order: Parameters<typeof orderRows>[1]) =>
  orderRows(SESSIONS, order as never, sessionValue as never).map(
    (row: { activityId: string }) => row.activityId
  );

describe('the exercise session order', () => {
  it('sorts date, best set and one-rep max, opening on the newest session', () => {
    expect(SESSION_COLUMNS).toEqual(['date', 'best', 'max']);
    expect(ids(SESSION_DEFAULT)).toEqual(['a', 'b', 'c']);
    expect(ids({ column: 'best', descending: true })).toEqual(['b', 'c', 'a']);
  });

  vaultIt('keeps a session without a one-rep max last in both directions', () => {
    expect(ids({ column: 'max', descending: true })).toEqual(['c', 'a', 'b']);
    expect(ids({ column: 'max', descending: false })).toEqual(['a', 'c', 'b']);
  });

  it('opens each column largest first and reverses on the second press', () => {
    const first = nextOrder(SESSION_DEFAULT, 'best', sessionFirstDescending('best'));
    expect(first).toEqual({ column: 'best', descending: true });
    expect(nextOrder(first, 'best', true)).toEqual({ column: 'best', descending: false });
  });
});
