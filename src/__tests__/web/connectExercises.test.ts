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
    index(1, 'Bench press', { sessions: 9, lastDone: 5_000 }),
    index(2, 'Back squat', { primaryMuscles: ['quadriceps'], secondaryMuscles: [], sessions: 4 }),
    index(3, 'Cable row', { primaryMuscles: ['lats'], sessions: 12, lastDone: 100 }),
  ];
  const equipment = new Map([
    [1, 'barbell'],
    [2, 'barbell'],
    [3, 'cable'],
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
