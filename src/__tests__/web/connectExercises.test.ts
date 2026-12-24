/**
 * Scenario: the exercises list keeps its order, search, muscle and equipment filters in the
 * address, lists every exercise the engine's index holds, and offers Compare for two to four
 * selected rows.
 *
 * Expected behaviour: an address read and written again is the same view, a value at its default
 * is left out, an unknown column falls back to the opening order, a filter that matches nothing is
 * told apart from a library with no exercises, and a selection past four names the limit.
 */

import {
  EXERCISES_OPENING,
  equipmentByExercise,
  exerciseListRows,
  exercisesCompareAction,
  exercisesRoute,
  exercisesView,
  type IndexRow,
} from '../../../web/connect/exercisesList';
import { exerciseCompareHref } from '../../../web/connect/exerciseCompare';
import { parse, write, type Route } from '../../../web/connect/router';
import { pageFor } from '../../../web/connect/pages';

const at = (query: [string, string][]): Route => ({ screen: 'exercises', id: null, query });

const index = (category: number, name: string, over: Partial<IndexRow> = {}): IndexRow => ({
  exerciseCategory: category,
  exerciseNameId: null,
  exerciseName: name,
  primaryMuscles: ['chest'],
  secondaryMuscles: ['triceps'],
  sessions: 3,
  firstDone: 1_000,
  lastDone: 2_000,
  bestSet: null,
  oneRepMax: null,
  bestVolume: null,
  recentOneRepMax: [],
  ...over,
});

describe('the exercises route', () => {
  it('is a page of its own, marked in the sidebar', () => {
    expect(parse('#/exercises')).toEqual(at([]));
    expect(pageFor(at([]))).toMatchObject({ key: 'exercises', nav: 'exercises' });
  });

  it('puts the exercise page under the list', () => {
    const page = pageFor({ screen: 'exercise', id: '4', query: [] });
    expect(page.nav).toBe('exercises');
    expect(page.parents.map((crumb) => crumb.href)).toEqual(['#/exercises']);
  });
});

describe('the exercises view in the address', () => {
  it('opens on the latest first with nothing searched or filtered', () => {
    expect(exercisesView(at([]))).toEqual(EXERCISES_OPENING);
    expect(exercisesRoute(EXERCISES_OPENING)).toEqual(at([]));
  });

  it('reads back what it wrote', () => {
    const view = {
      sort: 'sessions' as const,
      descending: false,
      search: 'press',
      muscle: 'chest',
      equipment: 'barbell',
    };
    const route = exercisesRoute(view);
    expect(exercisesView(parse(write(route)))).toEqual(view);
  });

  it('falls back to the opening order for a column the table does not have', () => {
    expect(exercisesView(at([['sort-exercises', 'nonsense:asc']]))).toEqual(EXERCISES_OPENING);
  });
});

describe('the rows', () => {
  const rows = [
    index(1, 'Bench press', { exerciseNameId: 10, sessions: 9, lastDone: 5_000 }),
    index(2, 'Back squat', {
      exerciseNameId: 20,
      primaryMuscles: ['quadriceps'],
      secondaryMuscles: [],
      sessions: 4,
    }),
    index(3, 'Cable row', {
      exerciseNameId: 30,
      primaryMuscles: ['lats'],
      sessions: 12,
      lastDone: 100,
    }),
  ];
  const equipment = equipmentByExercise([
    { category: 1, name: 10, equipment: 'barbell' },
    { category: 2, name: 20, equipment: 'barbell' },
    { category: 3, name: 30, equipment: 'cable' },
  ]);

  it('lists every exercise, latest first, when nothing is filtered', () => {
    expect(exerciseListRows(rows, equipment, EXERCISES_OPENING).map((r) => r.category)).toEqual([
      1, 2, 3,
    ]);
  });

  it('sorts by any column in either direction', () => {
    const view = { ...EXERCISES_OPENING, sort: 'sessions' as const, descending: true };
    expect(exerciseListRows(rows, equipment, view).map((r) => r.category)).toEqual([3, 1, 2]);
    expect(
      exerciseListRows(rows, equipment, { ...view, descending: false }).map((r) => r.category)
    ).toEqual([2, 1, 3]);
  });

  it('filters by muscle, primary or secondary, and by equipment', () => {
    const muscle = { ...EXERCISES_OPENING, muscle: 'triceps' };
    expect(exerciseListRows(rows, equipment, muscle).map((r) => r.category)).toEqual([1, 3]);
    const both = { ...muscle, equipment: 'cable' };
    expect(exerciseListRows(rows, equipment, both).map((r) => r.category)).toEqual([3]);
  });

  it('searches by name', () => {
    const view = { ...EXERCISES_OPENING, search: 'squat' };
    expect(exerciseListRows(rows, equipment, view).map((r) => r.category)).toEqual([2]);
  });
});

describe('equipment belongs to each exercise, not to its category', () => {
  // Two exercises of category 0 done with different equipment. The picker lists the barbell one
  // first when the athlete uses it more, and that must not decide the dumbbell one's equipment.
  const rows = [
    index(0, 'Bench press', { exerciseNameId: 1 }),
    index(0, 'Bench press', { exerciseNameId: 6 }),
  ];
  const equipment = equipmentByExercise([
    { category: 0, name: 1, equipment: 'barbell' },
    { category: 0, name: 6, equipment: 'dumbbell' },
  ]);

  it('gives each row its own equipment', () => {
    const listed = exerciseListRows(rows, equipment, EXERCISES_OPENING);
    expect(Object.fromEntries(listed.map((r) => [r.id, r.equipment]))).toEqual({
      '0.1': 'barbell',
      '0.6': 'dumbbell',
    });
  });

  it('filters each row by its own equipment', () => {
    const dumbbell = { ...EXERCISES_OPENING, equipment: 'dumbbell' };
    expect(exerciseListRows(rows, equipment, dumbbell).map((r) => r.id)).toEqual(['0.6']);
    const barbell = { ...EXERCISES_OPENING, equipment: 'barbell' };
    expect(exerciseListRows(rows, equipment, barbell).map((r) => r.id)).toEqual(['0.1']);
  });

  it('searches by the equipment of each row', () => {
    const view = { ...EXERCISES_OPENING, search: 'dumbbell' };
    expect(exerciseListRows(rows, equipment, view).map((r) => r.id)).toEqual(['0.6']);
  });

  it('leaves equipment blank for a row with no name id, not a guess from its category', () => {
    const bare = [index(0, 'Bench press')];
    expect(exerciseListRows(bare, equipment, EXERCISES_OPENING)[0].equipment).toBeNull();
    const dumbbell = { ...EXERCISES_OPENING, equipment: 'dumbbell' };
    expect(exerciseListRows(bare, equipment, dumbbell)).toEqual([]);
  });
});

describe('Compare on the selection', () => {
  const t = ((key: string, options?: { count?: number }) =>
    `${key}:${options?.count ?? ''}`) as never;
  const action = exercisesCompareAction(t);

  it('takes two to four rows', () => {
    expect(action.min).toBe(2);
    expect(action.max).toBe(4);
    expect(action.href?.([{ id: '1' }, { id: '2' }] as never)).toBe(
      exerciseCompareHref(['1', '2'])
    );
    expect(action.href?.([{ id: '1' }] as never)).toBeNull();
  });

  it('names the limit when five are selected', () => {
    expect(action.pastMaxLabel?.(4)).toContain('4');
  });
});
