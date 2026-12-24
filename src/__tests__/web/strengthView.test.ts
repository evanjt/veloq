import {
  exerciseId,
  exerciseMuscles,
  exerciseOf,
  SESSION_COLUMNS,
  SESSION_DEFAULT,
  sessionFirstDescending,
  sessionValue,
} from '../../../web/connect/strengthView';
import { nextOrder, orderRows } from '../../../web/connect/tableOrder';

const entry = (
  exerciseCategory: number,
  isPrimary: boolean,
  exerciseNameId: number | null = null
) => ({
  exerciseName: `exercise ${exerciseCategory}`,
  exerciseCategory,
  exerciseNameId,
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
    expect(exerciseMuscles(groups, { category: 7, name: null })).toEqual([
      { slug: 'chest', primary: true },
      { slug: 'triceps', primary: false },
      { slug: 'deltoids', primary: false },
    ]);
  });
});

describe('an exercise of a category', () => {
  it('is told from the other exercises of its category by its name', () => {
    const named = [
      { muscleSlug: 'quads', exercises: [entry(28, true, 6), entry(28, false, 0)] },
      { muscleSlug: 'glutes', exercises: [entry(28, true, 0)] },
    ];
    expect(exerciseMuscles(named, { category: 28, name: 6 })).toEqual([
      { slug: 'quads', primary: true },
    ]);
    expect(exerciseMuscles(named, { category: 28, name: 0 })).toEqual([
      { slug: 'glutes', primary: true },
      { slug: 'quads', primary: false },
    ]);
    expect(exerciseMuscles(named, { category: 28, name: null })).toEqual([]);
  });

  it('is written to a route id and read back from it', () => {
    expect(exerciseId({ category: 28, name: 6 })).toBe('28.6');
    expect(exerciseId({ category: 28, name: null })).toBe('28');
    expect(exerciseOf('28.6')).toEqual({ category: 28, name: 6 });
    expect(exerciseOf('28')).toEqual({ category: 28, name: null });
    for (const bad of [null, '', 'x', '-1', '28.', '28.x', '1.2.3', '70000', '28.70000'])
      expect(exerciseOf(bad)).toBeNull();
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

  it('opens each column largest first and reverses on the second press', () => {
    const first = nextOrder(SESSION_DEFAULT, 'best', sessionFirstDescending('best'));
    expect(first).toEqual({ column: 'best', descending: true });
    expect(nextOrder(first, 'best', true)).toEqual({ column: 'best', descending: false });
  });
});
