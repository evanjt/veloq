// The exercises page without a screen: its order, search, muscle and equipment filters as the
// address, the engine's exercise index as rows, and what the list says when it has none to show.
// The engine answers every exercise ever done; this only orders and narrows them. Pure, so a test
// drives it without a browser.

import type { TFunction } from 'i18next';

import { compareAction } from './compareAction';
import { exerciseCompareHref, MAX_EXERCISES } from './exerciseCompare';
import { exerciseId } from './strengthView';
import { queryValue, withQuery, type Route } from './router';
import type { Methods } from './schema';
import { nextOrder, orderRows, readTableOrder, writeTableOrder } from './tableOrder';
import { FILTER_KEY, matchesFilter, readFilterText } from './ui/filterText';

export type IndexRow = Methods['strength.exercises']['result']['exercises'][number];

const EXERCISES_TABLE = 'exercises';

const EXERCISE_COLUMNS = [
  'name',
  'muscles',
  'sessions',
  'last',
  'bestSet',
  'oneRepMax',
  'oneRepDate',
] as const;

export type ExerciseColumn = (typeof EXERCISE_COLUMNS)[number];

/** The columns whose first click sorts high to low. */
const NUMERIC_COLUMNS: readonly ExerciseColumn[] = [
  'sessions',
  'last',
  'bestSet',
  'oneRepMax',
  'oneRepDate',
];

export type ExercisesView = {
  sort: ExerciseColumn;
  /** Whether `sort` runs high to low. */
  descending: boolean;
  search: string;
  /** A muscle slug the exercise works, primary or secondary; null keeps every exercise. */
  muscle: string | null;
  /** An equipment name; null keeps every exercise. */
  equipment: string | null;
};

const OPEN_ORDER = { column: 'last', descending: true } as const;

export const EXERCISES_OPENING: ExercisesView = {
  sort: OPEN_ORDER.column,
  descending: OPEN_ORDER.descending,
  search: '',
  muscle: null,
  equipment: null,
};

/** The view an address names; an unknown column is the opening order. */
export function exercisesView(route: Route): ExercisesView {
  const order = readTableOrder<ExerciseColumn>(
    route,
    EXERCISES_TABLE,
    EXERCISE_COLUMNS,
    OPEN_ORDER
  );
  return {
    sort: order.column,
    descending: order.descending,
    search: readFilterText(route),
    muscle: queryValue(route, 'muscle') || null,
    equipment: queryValue(route, 'equipment') || null,
  };
}

/** The address of a view; a value at its default is not written. */
export function exercisesRoute(view: ExercisesView): Route {
  const base: Route = { screen: 'exercises', id: null, query: [] };
  const ordered = writeTableOrder(
    base,
    EXERCISES_TABLE,
    { column: view.sort, descending: view.descending },
    OPEN_ORDER
  );
  return withQuery(ordered, {
    [FILTER_KEY]: view.search.trim() === '' ? null : view.search,
    muscle: view.muscle,
    equipment: view.equipment,
  });
}

/** The order a click on a column head asks for, with the rest of the view kept. */
export function sortedBy(view: ExercisesView, column: ExerciseColumn): ExercisesView {
  const next = nextOrder(
    { column: view.sort, descending: view.descending },
    column,
    NUMERIC_COLUMNS.includes(column)
  );
  return { ...view, sort: next.column, descending: next.descending };
}

export type ExerciseListRow = {
  /** The exercise's route id. */
  id: string;
  category: number;
  name: string;
  primary: string[];
  secondary: string[];
  equipment: string | null;
  sessions: number;
  lastDone: number;
  bestSet: IndexRow['bestSet'];
  oneRepMax: IndexRow['oneRepMax'];
  trend: number[];
};

const rowOf = (row: IndexRow, equipment: ReadonlyMap<string, string>): ExerciseListRow => {
  const id = exerciseId({ category: row.exerciseCategory, name: row.exerciseNameId });
  return {
    id,
    category: row.exerciseCategory,
    name: row.exerciseName,
    primary: row.primaryMuscles,
    secondary: row.secondaryMuscles,
    // A row with no name id has no exercise to look up, so it is left blank rather than guessed.
    equipment: row.exerciseNameId === null ? null : (equipment.get(id) ?? null),
    sessions: row.sessions,
    lastDone: row.lastDone,
    bestSet: row.bestSet,
    oneRepMax: row.oneRepMax,
    trend: row.recentOneRepMax.map((record) => record.value),
  };
};

/** Every exercise the view keeps, in its order. `names` gives a muscle's words for the search. */
export function exerciseListRows(
  index: readonly IndexRow[],
  equipment: ReadonlyMap<string, string>,
  view: ExercisesView,
  names: (slug: string) => string = (slug) => slug
): ExerciseListRow[] {
  const kept = index
    .map((row) => rowOf(row, equipment))
    .filter(
      (row) =>
        (view.muscle === null ||
          row.primary.includes(view.muscle) ||
          row.secondary.includes(view.muscle)) &&
        (view.equipment === null || row.equipment === view.equipment) &&
        matchesFilter(view.search, [
          row.name,
          row.equipment,
          ...row.primary.map(names),
          ...row.secondary.map(names),
        ])
    );
  const value: Record<ExerciseColumn, (row: ExerciseListRow) => string | number | null> = {
    name: (row) => row.name,
    muscles: (row) => (row.primary[0] ? names(row.primary[0]) : null),
    sessions: (row) => row.sessions,
    last: (row) => row.lastDone,
    bestSet: (row) => row.bestSet?.bestSet.weight ?? null,
    oneRepMax: (row) => row.oneRepMax?.value ?? null,
    oneRepDate: (row) => row.oneRepMax?.date ?? null,
  };
  return orderRows(kept, { column: view.sort, descending: view.descending }, (row, column) =>
    value[column](row)
  );
}

/**
 * The equipment each exercise is done with, keyed by its id, from the picker's rows. A category's
 * exercises differ (a barbell and a dumbbell bench press share one), so a category cannot answer.
 */
export function equipmentByExercise(
  rows: readonly { category: number; name: number; equipment: string }[]
): Map<string, string> {
  return new Map(
    rows.map((row): [string, string] => [
      exerciseId({ category: row.category, name: row.name }),
      row.equipment,
    ])
  );
}

/** The Compare entry of the table's bulk bar: two to four exercises. */
export const exercisesCompareAction = (t: TFunction) =>
  compareAction<{ id: string }>(t, {
    max: MAX_EXERCISES,
    href: (chosen) => exerciseCompareHref(chosen.map((row) => row.id)),
  });
