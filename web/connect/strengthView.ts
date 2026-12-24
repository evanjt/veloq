// The strength page's reading of the engine's screen: the exercise table's rows, how strongly each
// muscle is drawn on the body, and how a balance pair splits between its two sides. Pure, so a test
// drives it without a browser. The volumes, verdicts and trends are the engine's; this only
// arranges them.

import type { TFunction } from 'i18next';

import type { Methods } from './schema';
import type { OrderValue } from './tableOrder';

type Screen = Methods['strength.screen']['result'];

export type ExerciseRow = {
  /** The exercise's route id. */
  id: string;
  category: number;
  nameId: number | null;
  name: string;
  sets: number;
  reps: number;
  volume: number;
  /** The muscles the period's exercises list this exercise under. */
  muscles: string[];
};

/**
 * One row per exercise of the period. The engine lists an exercise under every muscle it works, so
 * a row gathers those muscles, and `muscle` keeps only the exercises listed under it.
 */
export function exerciseRows(groups: Screen['exercises'], muscle: string | null): ExerciseRow[] {
  const rows = new Map<string, ExerciseRow>();
  for (const group of groups) {
    for (const exercise of group.exercises) {
      const id = exerciseId({
        category: exercise.exerciseCategory,
        name: exercise.exerciseNameId,
      });
      const held = rows.get(id);
      if (held) {
        held.muscles.push(group.muscleSlug);
      } else {
        rows.set(id, {
          id,
          category: exercise.exerciseCategory,
          nameId: exercise.exerciseNameId,
          name: exercise.exerciseName,
          sets: exercise.totalSets,
          reps: exercise.totalReps,
          volume: exercise.volume,
          muscles: [group.muscleSlug],
        });
      }
    }
  }
  const all = [...rows.values()];
  return muscle === null ? all : all.filter((row) => row.muscles.includes(muscle));
}

/**
 * The muscles an exercise works, from the engine's per-muscle exercise lists: the ones it targets
 * first, then the ones it assists, each in the engine's order. Empty when the period did not
 * train the exercise.
 */
export function exerciseMuscles(
  groups: Screen['exercises'],
  identity: ExerciseIdentity
): { slug: string; primary: boolean }[] {
  const worked = groups.flatMap((group) => {
    const hit = group.exercises.find(
      (exercise) =>
        exercise.exerciseCategory === identity.category && exercise.exerciseNameId === identity.name
    );
    return hit ? [{ slug: group.muscleSlug, primary: hit.isPrimary }] : [];
  });
  return [...worked.filter((m) => m.primary), ...worked.filter((m) => !m.primary)];
}

/**
 * How many of the period's exercises target a muscle first and how many only assist it, from the
 * engine's per-muscle exercise lists. None when no muscle is chosen or the period did not train it.
 */
export function muscleSplit(
  groups: Screen['exercises'],
  muscle: string | null
): { primary: number; secondary: number } | null {
  const group = muscle === null ? undefined : groups.find((g) => g.muscleSlug === muscle);
  if (group === undefined) return null;
  const primary = group.exercises.filter((exercise) => exercise.isPrimary).length;
  return { primary, secondary: group.exercises.length - primary };
}

/** The share of a pair's weighted sets each side holds, 0 to 1, or half each when neither was trained. */
export function pairShares(pair: Screen['summary']['balance'][number]): {
  left: number;
  right: number;
} {
  const total = pair.leftWeightedSets + pair.rightWeightedSets;
  return total > 0
    ? { left: pair.leftWeightedSets / total, right: pair.rightWeightedSets / total }
    : { left: 0.5, right: 0.5 };
}

/** The muscle a query names when the period trained it, else none. */
export function chosenMuscle(
  asked: string | null,
  volumes: Screen['summary']['muscleVolumes']
): string | null {
  return asked !== null && volumes.some((volume) => volume.slug === asked) ? asked : null;
}

/** One exercise: its category and its name within the category, absent for sets with none. */
export type ExerciseIdentity = { category: number; name: number | null };

/** The id a route or query carries for an exercise: `category`, or `category.name`. */
export function exerciseId({ category, name }: ExerciseIdentity): string {
  return name === null ? String(category) : `${category}.${name}`;
}

const identifier = (text: string): number | null => {
  const value = Number(text);
  return /^\d+$/.test(text) && value <= 65535 ? value : null;
};

/** The exercise a route or query id names, or null when it names none. */
export function exerciseOf(id: string | null): ExerciseIdentity | null {
  if (id === null) return null;
  const [first, second, ...rest] = id.split('.');
  const category = identifier(first ?? '');
  const name = second === undefined ? null : identifier(second);
  if (category === null || rest.length > 0 || (second !== undefined && name === null)) return null;
  return { category, name };
}

/** The muscle a week trained most, by weighted sets; none when the week trained nothing. */
export function mostWorkedMuscle(
  week: Pick<Screen['weekly'][number], 'muscleVolumes'>
): { slug: string; weightedSets: number } | null {
  let best: { slug: string; weightedSets: number } | null = null;
  for (const volume of week.muscleVolumes) {
    if (best === null || volume.weightedSets > best.weightedSets) {
      best = { slug: volume.slug, weightedSets: volume.weightedSets };
    }
  }
  return best;
}

/** The split of a chosen muscle in words, each count agreeing with its noun. */
export function splitText(t: TFunction, split: { primary: number; secondary: number }): string {
  return [
    t('connectPage.strength.muscleSplitFirst', { count: split.primary }),
    t('connectPage.strength.muscleSplitAssist', { count: split.secondary }),
  ].join(', ');
}

type Session = Methods['strength.exercise']['result']['sessions'][number];

/** The exercise sessions table's sortable columns. */
export const SESSION_COLUMNS = ['date', 'best', 'max', 'volume', 'sets'] as const;
export type SessionColumn = (typeof SESSION_COLUMNS)[number];

/** Newest first, the order the engine lists them in. */
export const SESSION_DEFAULT = { column: 'date', descending: true } as const;

/** Every sessions column opens largest first. */
export const sessionFirstDescending = (_column: string) => true;

/** What a session holds in a sortable column: its best set is ordered by weight. */
export const sessionValue = (row: Session, column: SessionColumn): OrderValue =>
  column === 'date'
    ? row.date
    : column === 'best'
      ? row.bestSet.weight
      : column === 'max'
        ? row.estimatedOneRepMax
        : column === 'volume'
          ? row.volume
          : row.setCount;
