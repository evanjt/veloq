import {
  exerciseMuscles,
  SESSION_COLUMNS,
  SESSION_DEFAULT,
  sessionFirstDescending,
  sessionValue,
} from '../../../web/connect/strengthView';
import { nextOrder, orderRows } from '../../../web/connect/tableOrder';

const entry = (exerciseCategory: number, isPrimary: boolean) => ({
  exerciseName: `exercise ${exerciseCategory}`,
  exerciseCategory,
  totalSets: 1,
  totalReps: 1,
  volume: 1,
  activityCount: 1,
  isPrimary,
});

const groups = [
  { muscleSlug: 'triceps', exercises: [entry(7, false), entry(9, true)] },
  { muscleSlug: 'chest', exercises: [entry(7, true)] },
  { muscleSlug: 'deltoids', exercises: [entry(7, false)] },
  { muscleSlug: 'abs', exercises: [entry(9, true)] },
];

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

/**
 * Scenario: the exercise page lists the muscles an exercise works from the strength screen's
 * per-muscle exercise lists.
 *
 * Expected behaviour: targeted muscles come before assisted ones, each in the engine's order, and
 * an exercise the period did not train has none.
 */

describe('exerciseMuscles', () => {
  it('lists the targeted muscles first, then the assisted, keeping the engine’s order', () => {
    expect(exerciseMuscles(groups, 7)).toEqual([
      { slug: 'chest', primary: true },
      { slug: 'triceps', primary: false },
      { slug: 'deltoids', primary: false },
    ]);
  });

  vaultIt('is empty for an exercise no muscle lists, and for no groups', () => {
    expect(exerciseMuscles(groups, 99)).toEqual([]);
    expect(exerciseMuscles([], 7)).toEqual([]);
  });
});

/**
 * Scenario: an exercise's sessions are ordered by a column head and the order sits in the address.
 *
 * Expected behaviour: the table opens newest first; date, best set, one-rep max, volume and sets are the
 * sortable columns, each opening largest first; a session with no value stays last either way.
 */

describe('the exercise session order', () => {
  it('sorts date, best set, one-rep max, volume and sets, opening on the newest session', () => {
    expect(SESSION_COLUMNS).toEqual(['date', 'best', 'max', 'volume', 'sets']);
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
