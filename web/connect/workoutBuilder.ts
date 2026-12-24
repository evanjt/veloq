// The strength workout builder without a screen: the draft the page holds
// while an athlete builds a workout, and the asks it sends the engine. The
// engine owns the catalogue, the ranking, last-time sets and what a saved
// workout is; this only edits the list the athlete is building and says which
// question to ask.

import { parseDecimalInput } from '@/shared/format/decimalInput';

import { tapBody } from '../../src/features/strength/lib/pickerFilter';
import { leavesPage } from './router';
import type { Methods } from './schema';

export type DraftSet =
  Methods['strength.saveWorkout']['params']['exercises'][number]['sets'][number];
export type DraftExercise = Methods['strength.saveWorkout']['params']['exercises'][number];
export type DraftGroup = Methods['strength.saveWorkout']['params']['groups'][number];
export type PickerAsk = Methods['strength.picker']['params'];
export type PickerRow = Methods['strength.picker']['result']['rows'][number];

/** The workout being built: `id` is the saved workout it replaces, null for a new one. */
export type Draft = {
  id: string | null;
  name: string;
  exercises: DraftExercise[];
  groups: DraftGroup[];
  /** The rest between sets chosen for the workout while it has no exercise to hold it. */
  restSecs?: number | null;
};

/** What the athlete has typed and pressed in the picker. */
export type PickerState = {
  query: string;
  equipment: string[];
  region: string | null;
  muscle: string | null;
};

/** The set a row starts as: nothing asked of it yet. */
const BLANK_SET: Readonly<DraftSet> = Object.freeze({
  reps: null,
  weight: null,
  durationSecs: null,
  side: null,
  warmUp: false,
});

export const blankDraft = (): Draft => ({ id: null, name: '', exercises: [], groups: [] });

export const openingPicker = (): PickerState => ({
  query: '',
  equipment: [],
  region: null,
  muscle: null,
});

/**
 * The ask for the picker's list: the filters and query as typed, and the
 * exercise last in the draft, whose usual followers the engine puts first.
 */
export function pickerAsk(picker: PickerState, draft: Draft, nowWallSeconds: number): PickerAsk {
  const last = draft.exercises[draft.exercises.length - 1];
  return {
    equipment: picker.equipment,
    region: picker.region,
    muscle: picker.muscle,
    query: picker.query,
    afterCategory: last?.category ?? null,
    afterName: last?.name ?? null,
    nowWallSeconds,
  };
}

/** A chip pressed again leaves the list; the region and the muscle it holds are chosen one at a time. */
export function toggledEquipment(picker: PickerState, slug: string): PickerState {
  const equipment = picker.equipment.includes(slug)
    ? picker.equipment.filter((held) => held !== slug)
    : [...picker.equipment, slug];
  return { ...picker, equipment };
}

/** A tap on the figure: the first tap in a region chooses it, a second one inside it chooses a muscle. */
export function tappedBody(
  picker: PickerState,
  slug: string,
  muscles: readonly { slug: string; region: string }[]
): PickerState {
  const { region, muscle } = tapBody(picker, slug, muscles);
  return { ...picker, region, muscle };
}

/** The picker without a region or muscle, keeping its equipment and query. */
export const clearedBody = (picker: PickerState): PickerState => ({
  ...picker,
  region: null,
  muscle: null,
});

/** The rest an exercise is followed by: its group's when the group holds one, its own otherwise. */
const restOf = (draft: Draft, exercise: DraftExercise): number | null =>
  draft.groups.find((group) => group.groupNo === exercise.groupNo)?.restSecs ?? exercise.restSecs;

/**
 * The rest between sets the whole workout holds, null for none or when its exercises differ. A new
 * workout with no exercise yet holds what was chosen, the phone's default until then.
 */
export function workoutRest(draft: Draft, defaultRest: number | null): number | null {
  const [first, ...others] = draft.exercises;
  if (!first) {
    if (draft.restSecs !== undefined) return draft.restSecs;
    return draft.id === null ? defaultRest : null;
  }
  const rest = restOf(draft, first);
  return others.every((exercise) => restOf(draft, exercise) === rest) ? rest : null;
}

/** The draft with one rest between sets on every exercise and group; null removes it. */
export function withWorkoutRest(draft: Draft, secs: number | null): Draft {
  return {
    ...draft,
    restSecs: secs,
    exercises: draft.exercises.map((exercise) => ({ ...exercise, restSecs: secs })),
    groups: draft.groups.map((group) => ({ ...group, restSecs: secs })),
  };
}

/** The draft with the exercise at the end, carrying the sets the engine gave it, or one blank set. */
export function withExercise(
  draft: Draft,
  category: number,
  name: number | null,
  sets: DraftSet[],
  defaultRest: number | null = null
): Draft {
  // A workout whose exercises differ has no rest to pass on, so a new one falls back to the default.
  const shared = workoutRest(draft, defaultRest);
  const mixed = shared === null && draft.exercises.some((held) => restOf(draft, held) !== null);
  const exercise: DraftExercise = {
    category,
    name,
    groupNo: null,
    restSecs: mixed && draft.id === null ? defaultRest : shared,
    sets: sets.length > 0 ? sets : [{ ...BLANK_SET }],
  };
  return { ...draft, exercises: [...draft.exercises, exercise] };
}

const replaceAt = <T>(items: T[], index: number, next: T): T[] =>
  items.map((item, at) => (at === index ? next : item));

/** The draft without the exercise at `index`, and without a group it leaves empty. */
export function withoutExercise(draft: Draft, index: number): Draft {
  const exercises = draft.exercises.filter((_, at) => at !== index);
  const used = new Set(exercises.map((exercise) => exercise.groupNo));
  return { ...draft, exercises, groups: draft.groups.filter((group) => used.has(group.groupNo)) };
}

/**
 * The draft with a removed exercise back at `index` (or at the end when the list is now shorter),
 * with the groups its removal left empty, so an undo puts back what the removal took.
 */
export function restoredExercise(
  draft: Draft,
  index: number,
  exercise: DraftExercise,
  groups: Draft['groups']
): Draft {
  const exercises = [...draft.exercises];
  exercises.splice(Math.min(index, exercises.length), 0, exercise);
  const kept = new Set(draft.groups.map((group) => group.groupNo));
  return {
    ...draft,
    exercises,
    groups: [...draft.groups, ...groups.filter((g) => !kept.has(g.groupNo))],
  };
}

/**
 * The draft settled by the engine's group rule: a group of one ends, a group's members sit
 * together where its first member is, groups are numbered 1, 2, ... in the order they appear, and
 * a group keeps only the rest it was given while an exercise belongs to it.
 */
function settledGroups(draft: Draft): Draft {
  const counts = new Map<number, number>();
  for (const { groupNo } of draft.exercises) {
    if (groupNo !== null) counts.set(groupNo, (counts.get(groupNo) ?? 0) + 1);
  }
  const alone = (groupNo: number | null): boolean =>
    groupNo !== null && (counts.get(groupNo) ?? 0) < 2;
  const ordered: DraftExercise[] = [];
  const placed = new Set<number>();
  for (const exercise of draft.exercises) {
    const { groupNo } = exercise;
    if (groupNo === null || alone(groupNo)) {
      ordered.push({ ...exercise, groupNo: null });
    } else if (!placed.has(groupNo)) {
      placed.add(groupNo);
      ordered.push(...draft.exercises.filter((other) => other.groupNo === groupNo));
    }
  }
  const numbers = new Map<number, number>();
  for (const { groupNo } of ordered) {
    if (groupNo !== null && !numbers.has(groupNo)) numbers.set(groupNo, numbers.size + 1);
  }
  const exercises = ordered.map((exercise) =>
    exercise.groupNo === null
      ? exercise
      : { ...exercise, groupNo: numbers.get(exercise.groupNo) ?? null }
  );
  const groups = [...numbers].map(([was, groupNo]) => ({
    groupNo,
    restSecs: draft.groups.find((group) => group.groupNo === was)?.restSecs ?? null,
  }));
  return { ...draft, exercises, groups };
}

/** The exercise at `index` put in the group of the one above it, which starts one when it has none. */
export function grouped(draft: Draft, index: number): Draft {
  const held = draft.exercises[index];
  const above = draft.exercises[index - 1];
  if (!held || !above) return draft;
  const used = Math.max(0, ...draft.exercises.map((e) => e.groupNo ?? 0));
  const groupNo = above.groupNo ?? used + 1;
  const exercises = draft.exercises.map((exercise, at) =>
    at === index - 1 || at === index ? { ...exercise, groupNo } : exercise
  );
  return settledGroups({ ...draft, exercises });
}

/** The exercise at `index` out of its group; a group left with one member ends. */
export function ungrouped(draft: Draft, index: number): Draft {
  const held = draft.exercises[index];
  if (!held || held.groupNo === null) return draft;
  return settledGroups({
    ...draft,
    exercises: replaceAt(draft.exercises, index, { ...held, groupNo: null }),
  });
}

/** The rest after an exercise, or after a group, in seconds; null clears it. An unknown target changes nothing. */
export function withRest(
  draft: Draft,
  target: { exercise: number } | { group: number },
  secs: number | null
): Draft {
  if ('exercise' in target) {
    const held = draft.exercises[target.exercise];
    if (!held) return draft;
    return {
      ...draft,
      exercises: replaceAt(draft.exercises, target.exercise, { ...held, restSecs: secs }),
    };
  }
  if (!draft.groups.some((group) => group.groupNo === target.group)) return draft;
  return {
    ...draft,
    groups: draft.groups.map((group) =>
      group.groupNo === target.group ? { ...group, restSecs: secs } : group
    ),
  };
}

/** A rest typed as seconds or as m:ss: empty clears it, anything else that is not a time is refused. */
export function typedRest(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const clock = /^(\d+):([0-5]\d)$/.exec(trimmed);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  return /^\d+$/.test(trimmed) ? Number(trimmed) : undefined;
}

/**
 * The exercise at `index` moved one place up or down; at an end it stays. An ungrouped exercise
 * steps over a whole block, and a member at the edge of its block leaves it.
 */
export function movedExercise(draft: Draft, index: number, by: -1 | 1): Draft {
  const target = index + by;
  const moved = draft.exercises[index];
  const other = draft.exercises[target];
  if (moved === undefined || other === undefined) return draft;
  const free: DraftExercise =
    moved.groupNo !== null && moved.groupNo !== other.groupNo ? { ...moved, groupNo: null } : moved;
  const exercises = [...draft.exercises];
  exercises.splice(index, 1);
  let to = target;
  if (free.groupNo === null && other.groupNo !== null) {
    while (
      to + by >= 0 &&
      to + by < draft.exercises.length &&
      draft.exercises[to + by]?.groupNo === other.groupNo
    ) {
      to += by;
    }
  }
  exercises.splice(to, 0, free);
  return settledGroups({ ...draft, exercises });
}

/** The exercise at `from` taken out and put back at `to`; a place off the list leaves the draft alone. */
export function movedTo(draft: Draft, from: number, to: number): Draft {
  const count = draft.exercises.length;
  if (from === to || from < 0 || to < 0 || from >= count || to >= count) return draft;
  const exercises = [...draft.exercises];
  const [moved] = exercises.splice(from, 1);
  if (moved === undefined) return draft;
  exercises.splice(to, 0, moved);
  return settledGroups({ ...draft, exercises });
}

/** A run of exercises the engine treats as one: a whole group, or a single ungrouped exercise. */
function unitsOf(exercises: DraftExercise[]): number[][] {
  const units: number[][] = [];
  exercises.forEach((exercise, at) => {
    const last = units[units.length - 1];
    const before = last === undefined ? undefined : exercises[last[0] ?? 0];
    if (last && exercise.groupNo !== null && before?.groupNo === exercise.groupNo) last.push(at);
    else units.push([at]);
  });
  return units;
}

/**
 * The selected exercises moved one place up or down as a block, keeping their order and their
 * groups, with where they sit afterwards. A group with any selected member moves whole, and a
 * block steps over a whole group or exercise at a time; at an end it stays.
 */
export function movedBlock(
  draft: Draft,
  selected: number[],
  by: -1 | 1
): { draft: Draft; selected: number[] } {
  const picked = new Set(selected);
  const units = unitsOf(draft.exercises);
  const chosen = units.map((unit) => unit.some((at) => picked.has(at)));
  const order = units.map((_, at) => at);
  const indices = by === 1 ? [...order].reverse() : order;
  for (const at of indices) {
    const to = at + by;
    if (!chosen[at] || chosen[to] !== false) continue;
    [order[at], order[to]] = [order[to] as number, order[at] as number];
    [chosen[at], chosen[to]] = [false, true];
  }
  // `chosen` was swapped in step with `order`, so it now reads by new position.
  const moved = order.some((unit, at) => unit !== at);
  if (!moved) return { draft, selected: [...selected].sort((a, b) => a - b) };
  const exercises: DraftExercise[] = [];
  const now: number[] = [];
  order.forEach((unit, position) => {
    for (const at of units[unit] ?? []) {
      if (chosen[position]) now.push(exercises.length);
      exercises.push(draft.exercises[at] as DraftExercise);
    }
  });
  return { draft: settledGroups({ ...draft, exercises }), selected: now };
}

/** Every index from one to the other, in order, whichever is larger. */
export function selectedRange(from: number, to: number): number[] {
  const low = Math.min(from, to);
  return Array.from({ length: Math.abs(to - from) + 1 }, (_, at) => low + at);
}

/** The selection with `index` added, or taken out when it is in. */
export function toggledSelection(selected: number[], index: number): number[] {
  return selected.includes(index)
    ? selected.filter((at) => at !== index)
    : [...selected, index].sort((a, b) => a - b);
}

/** The selected exercises put in one group, which pulls them together; fewer than two change nothing. */
export function groupedSelection(draft: Draft, selected: number[]): Draft {
  const picked = new Set(selected.filter((at) => draft.exercises[at] !== undefined));
  if (picked.size < 2) return draft;
  const groupNo = Math.max(0, ...draft.exercises.map((e) => e.groupNo ?? 0)) + 1;
  const exercises = draft.exercises.map((e, at) => (picked.has(at) ? { ...e, groupNo } : e));
  return settledGroups({ ...draft, exercises });
}

/** The selected exercises out of their groups; a group left with one member ends. */
export function ungroupedSelection(draft: Draft, selected: number[]): Draft {
  const picked = new Set(selected);
  const exercises = draft.exercises.map((e, at) =>
    picked.has(at) && e.groupNo !== null ? { ...e, groupNo: null } : e
  );
  return settledGroups({ ...draft, exercises });
}

/** The draft without the exercises at `indices`, and without a group they leave empty. */
export function withoutExercises(draft: Draft, indices: number[]): Draft {
  const gone = new Set(indices);
  const exercises = draft.exercises.filter((_, at) => !gone.has(at));
  const used = new Set(exercises.map((exercise) => exercise.groupNo));
  return { ...draft, exercises, groups: draft.groups.filter((group) => used.has(group.groupNo)) };
}

/** Exercises removed together put back, each at the place it held, with the groups the removal ended. */
export function restoredExercises(
  draft: Draft,
  removed: { at: number; exercise: DraftExercise }[],
  groups: Draft['groups']
): Draft {
  return [...removed]
    .sort((a, b) => a.at - b.at)
    .reduce((held, { at, exercise }) => restoredExercise(held, at, exercise, groups), draft);
}

/** A set in the grid: the exercise, the set within it and the column of its fields. */
export type Cell = { exercise: number; set: number; column: number };

/** How many fields a set row holds in the grid: reps, weight and duration. */
const GRID_COLUMNS = 3;

const rowsOf = (draft: Draft, exercise: number): number =>
  draft.exercises[exercise]?.sets.length ?? 0;

/** The cell after this one in reading order, crossing into the next exercise; none after the last. */
export function nextCell(draft: Draft, cell: Cell): Cell | null {
  if (cell.column + 1 < GRID_COLUMNS) return { ...cell, column: cell.column + 1 };
  if (cell.set + 1 < rowsOf(draft, cell.exercise)) {
    return { exercise: cell.exercise, set: cell.set + 1, column: 0 };
  }
  return nextRowStart(draft, cell.exercise, 0);
}

function nextRowStart(draft: Draft, after: number, column: number): Cell | null {
  for (let exercise = after + 1; exercise < draft.exercises.length; exercise += 1) {
    if (rowsOf(draft, exercise) > 0) return { exercise, set: 0, column };
  }
  return null;
}

/** The cell before this one in reading order; none before the first. */
export function previousCell(draft: Draft, cell: Cell): Cell | null {
  if (cell.column > 0) return { ...cell, column: cell.column - 1 };
  const last = GRID_COLUMNS - 1;
  if (cell.set > 0) return { exercise: cell.exercise, set: cell.set - 1, column: last };
  return previousRowEnd(draft, cell.exercise, last);
}

function previousRowEnd(draft: Draft, before: number, column: number): Cell | null {
  for (let exercise = before - 1; exercise >= 0; exercise -= 1) {
    const rows = rowsOf(draft, exercise);
    if (rows > 0) return { exercise, set: rows - 1, column };
  }
  return null;
}

/** The cell under this one in the same column, crossing into the next exercise; none under the last. */
export function cellBelow(draft: Draft, cell: Cell): Cell | null {
  if (cell.set + 1 < rowsOf(draft, cell.exercise)) return { ...cell, set: cell.set + 1 };
  return nextRowStart(draft, cell.exercise, cell.column);
}

/** The cell over this one in the same column; none over the first. */
export function cellAbove(draft: Draft, cell: Cell): Cell | null {
  if (cell.set > 0) return { ...cell, set: cell.set - 1 };
  return previousRowEnd(draft, cell.exercise, cell.column);
}

/** Whether a set row holds nothing the athlete asked for. */
export function isEmptySet(set: DraftSet): boolean {
  return set.reps === null && set.weight === null && set.durationSecs === null;
}

/** The set at `set` made a copy of the one above it in its exercise; the first row has none above. */
export function copiedFromAbove(draft: Draft, exercise: number, set: number): Draft {
  const held = draft.exercises[exercise];
  const above = held?.sets[set - 1];
  if (!held || !above) return draft;
  const sets = replaceAt(held.sets, set, { ...above });
  return { ...draft, exercises: replaceAt(draft.exercises, exercise, { ...held, sets }) };
}

/** A new draft with the same exercises, groups and rests under the name with `suffix` after it. */
export function duplicated(draft: Draft, suffix: string): Draft {
  return {
    id: null,
    name: `${draft.name.trim()} ${suffix}`.trim(),
    exercises: draft.exercises.map((exercise) => ({
      ...exercise,
      sets: exercise.sets.map((set) => ({ ...set })),
    })),
    groups: draft.groups.map((group) => ({ ...group })),
  };
}

/** One value of one set, `null` clearing it. */
export function editedSet<K extends 'reps' | 'weight' | 'durationSecs' | 'side' | 'warmUp'>(
  draft: Draft,
  exercise: number,
  set: number,
  key: K,
  value: DraftSet[K]
): Draft {
  const held = draft.exercises[exercise];
  if (!held || !held.sets[set]) return draft;
  const sets = replaceAt(held.sets, set, { ...held.sets[set], [key]: value });
  return { ...draft, exercises: replaceAt(draft.exercises, exercise, { ...held, sets }) };
}

/** A set added after the last, a copy of it so the athlete changes only what differs. */
export function withSet(draft: Draft, exercise: number): Draft {
  const held = draft.exercises[exercise];
  if (!held) return draft;
  const last = held.sets[held.sets.length - 1];
  const next: DraftSet = last ? { ...last } : { ...BLANK_SET };
  return {
    ...draft,
    exercises: replaceAt(draft.exercises, exercise, { ...held, sets: [...held.sets, next] }),
  };
}

/** The exercise without the set at `set`; the last set stays, since an exercise with none is not planned. */
export function withoutSet(draft: Draft, exercise: number, set: number): Draft {
  const held = draft.exercises[exercise];
  if (!held || held.sets.length <= 1) return draft;
  const sets = held.sets.filter((_, at) => at !== set);
  return { ...draft, exercises: replaceAt(draft.exercises, exercise, { ...held, sets }) };
}

/** The sets of an exercise replaced by another's, as the engine gave them. */
export function withSetsFrom(draft: Draft, exercise: number, sets: DraftSet[]): Draft {
  const held = draft.exercises[exercise];
  if (!held || sets.length === 0) return draft;
  return {
    ...draft,
    exercises: replaceAt(draft.exercises, exercise, {
      ...held,
      sets: sets.map((set) => ({ ...set })),
    }),
  };
}

/** The sets `source` holds for the same exercise as `held`, or none. */
export function setsOfSame(source: DraftExercise[], held: DraftExercise): DraftSet[] {
  return (
    source.find((other) => other.category === held.category && other.name === held.name)?.sets ?? []
  );
}

/** The draft a saved workout opens as. */
export function fromWorkout(
  workout: NonNullable<Methods['strength.workout']['result']['workout']>
): Draft {
  return {
    id: workout.id,
    name: workout.name,
    exercises: workout.exercises,
    groups: workout.groups,
  };
}

/**
 * The ask that puts a deleted workout back: what the phone held of it before the delete, with the
 * times its list row carried so it takes its old place in the list.
 */
export function restoreAsk(
  row: Methods['strength.workouts']['result']['workouts'][number],
  workout: NonNullable<Methods['strength.workout']['result']['workout']>
): Methods['strength.restoreWorkout']['params'] {
  return {
    id: workout.id,
    name: workout.name,
    exercises: workout.exercises,
    groups: workout.groups,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
  };
}

/** A new draft that starts from a recent group's exercises and the sets the engine read for them. */
export function fromGroup(
  group: Methods['strength.groups']['result']['groups'][number],
  defaultRest: number | null = null
): Draft {
  return {
    ...blankDraft(),
    exercises: group.exercises.map((exercise) => ({
      ...exercise,
      restSecs: exercise.restSecs ?? defaultRest,
    })),
  };
}

/** What a draft still lacks before it can be saved: a name, an exercise. */
export const missingFields = (draft: Draft): ('name' | 'exercises')[] => [
  ...(draft.name.trim() === '' ? (['name'] as const) : []),
  ...(draft.exercises.length === 0 ? (['exercises'] as const) : []),
];

/** The ask that saves the draft as it stands. */
export const saveAsk = (draft: Draft): Methods['strength.saveWorkout']['params'] => ({
  id: draft.id,
  name: draft.name.trim(),
  exercises: draft.exercises,
  groups: draft.groups,
});

/** A number typed into a set's field: empty clears it, anything else must be a non-negative number. */
export function typedNumber(text: string): number | null | undefined {
  if (text.trim() === '') return null;
  const value = parseDecimalInput(text);
  return value !== null && value >= 0 ? value : undefined;
}

/** `category.name` as the key a name table reads. */
export const exerciseKey = (category: number, name: number | null): string =>
  `${category}.${name ?? ''}`;

/**
 * The names the picker's rows carry, by exercise key. The picker always sends a name number, while
 * an exercise the athlete did without one carries none, so each category also answers to the
 * absent name: with its row for name zero, or the first row the category has.
 */
export function namesOf(rows: PickerRow[]): Map<string, string> {
  const names = new Map(rows.map((row) => [exerciseKey(row.category, row.name), row.displayName]));
  const unnamed = new Map<number, string>();
  for (const row of rows) {
    if (row.name === 0 || !unnamed.has(row.category)) unnamed.set(row.category, row.displayName);
  }
  for (const [category, displayName] of unnamed)
    names.set(exerciseKey(category, null), displayName);
  return names;
}

/** Which way a key press moves the focused exercise card: Alt with Up or Down, and nothing else. */
export function reorderStep(press: { key: string; altKey: boolean }): -1 | 1 | null {
  if (!press.altKey) return null;
  if (press.key === 'ArrowUp') return -1;
  if (press.key === 'ArrowDown') return 1;
  return null;
}

/** Whether the draft differs from the workout it started as, compared by content. */
export function isChanged(draft: Draft, started: Draft): boolean {
  return JSON.stringify(draft) !== JSON.stringify(started);
}

/**
 * Whether going from one address to another leaves the workout being edited. A change of the
 * filter text in the query keeps the same screen and workout, so it leaves nothing behind.
 */
export const leavesWorkout = leavesPage;
