import type { FfiLinkDraftExercise, FfiLinkDraftGroup, FfiLinkDraftSet } from 'veloqrs';

/** One exercise of the workout a builder holds, named for the page and not for the engine. */
interface BuildExercise {
  category: number;
  name?: number | undefined;
  label: string;
  /** The group it is done with, the same number on each neighbour in it. */
  groupNo?: number | undefined;
  /** The rest after it when it is in no group. */
  restSecs?: number | undefined;
  sets: FfiLinkDraftSet[];
}

interface BuildGroup {
  groupNo: number;
  restSecs?: number | undefined;
}

export interface BuildState {
  name: string;
  exercises: BuildExercise[];
  /** The rest after each group, by its number. */
  groups: BuildGroup[];
}

/** The most sets one exercise holds, and exercises one workout holds, so a body stays small. */
const MAX_BUILD_SETS = 30;
const MAX_BUILD_EXERCISES = 30;

/** The longest rest, in seconds, the builder steps to. */
export const MAX_REST_SECS = 600;
export const REST_STEP_SECS = 15;

const blankSet = (): FfiLinkDraftSet => ({ warmUp: false });

/** Group numbers that no exercise uses are dropped, and a group of one is no group. */
function tidy(state: BuildState): BuildState {
  const members = new Map<number, number>();
  for (const exercise of state.exercises) {
    if (exercise.groupNo !== undefined) {
      members.set(exercise.groupNo, (members.get(exercise.groupNo) ?? 0) + 1);
    }
  }
  const exercises = state.exercises.map((exercise) =>
    exercise.groupNo !== undefined && (members.get(exercise.groupNo) ?? 0) < 2
      ? { ...exercise, groupNo: undefined }
      : exercise
  );
  const groups = state.groups.filter((group) => (members.get(group.groupNo) ?? 0) >= 2);
  return { ...state, exercises, groups };
}

function nextGroupNo(state: BuildState): number {
  return state.exercises.reduce((top, e) => Math.max(top, e.groupNo ?? 0), 0) + 1;
}

export function addExercise(
  state: BuildState,
  picked: { category: number; name?: number | undefined; label: string }
): BuildState {
  if (state.exercises.length >= MAX_BUILD_EXERCISES) return state;
  return {
    ...state,
    exercises: [...state.exercises, { ...picked, sets: [blankSet()] }],
  };
}

export function removeExercise(state: BuildState, index: number): BuildState {
  return tidy({ ...state, exercises: state.exercises.filter((_, i) => i !== index) });
}

/** Moves an exercise one place. It leaves its group unless it stays beside one of its group. */
export function moveExercise(state: BuildState, index: number, direction: 1 | -1): BuildState {
  const to = index + direction;
  if (to < 0 || to >= state.exercises.length) return state;
  const exercises = [...state.exercises];
  const moved = exercises[index];
  const other = exercises[to];
  if (!moved || !other) return state;
  const together = moved.groupNo !== undefined && moved.groupNo === other.groupNo;
  exercises[index] = other;
  exercises[to] = together ? moved : { ...moved, groupNo: undefined };
  return tidy({ ...state, exercises });
}

/** Whether exercise `index` is done with the one after it. */
export function groupedWithNext(state: BuildState, index: number): boolean {
  const here = state.exercises[index]?.groupNo;
  return here !== undefined && here === state.exercises[index + 1]?.groupNo;
}

/** Done with the next exercise as one group, or split from it when they already are. */
export function toggleGroupWithNext(state: BuildState, index: number): BuildState {
  const here = state.exercises[index];
  const next = state.exercises[index + 1];
  if (!here || !next) return state;
  if (!groupedWithNext(state, index)) {
    const groupNo = here.groupNo ?? next.groupNo ?? nextGroupNo(state);
    const exercises = state.exercises.map((exercise, i) =>
      i === index || i === index + 1
        ? { ...exercise, groupNo, restSecs: undefined }
        : exercise.groupNo !== undefined && exercise.groupNo === next.groupNo
          ? { ...exercise, groupNo }
          : exercise
    );
    const groups = state.groups.some((g) => g.groupNo === groupNo)
      ? state.groups
      : [...state.groups, { groupNo }];
    return tidy({ ...state, exercises, groups });
  }
  // Everything after `index` in the group becomes a group of its own.
  const old = here.groupNo as number;
  const fresh = nextGroupNo(state);
  const rest = state.groups.find((g) => g.groupNo === old)?.restSecs;
  const exercises = state.exercises.map((exercise, i) =>
    i > index && exercise.groupNo === old ? { ...exercise, groupNo: fresh } : exercise
  );
  return tidy({
    ...state,
    exercises,
    groups: [...state.groups, { groupNo: fresh, restSecs: rest }],
  });
}

/** The rest after exercise `index`, or after its group when it ends one. Undefined when none. */
export function restAfter(state: BuildState, index: number): number | undefined {
  const exercise = state.exercises[index];
  if (!exercise) return undefined;
  if (exercise.groupNo === undefined) return exercise.restSecs;
  return state.groups.find((g) => g.groupNo === exercise.groupNo)?.restSecs;
}

/** Whether a rest belongs after exercise `index`: it is in no group, or it ends its group. */
export function endsRest(state: BuildState, index: number): boolean {
  return !groupedWithNext(state, index);
}

export function setRest(state: BuildState, index: number, secs: number | undefined): BuildState {
  const exercise = state.exercises[index];
  if (!exercise) return state;
  const rest = secs === undefined || secs <= 0 ? undefined : Math.min(secs, MAX_REST_SECS);
  if (exercise.groupNo === undefined) {
    return {
      ...state,
      exercises: state.exercises.map((e, i) => (i === index ? { ...e, restSecs: rest } : e)),
    };
  }
  const groupNo = exercise.groupNo;
  const kept = state.groups.filter((g) => g.groupNo !== groupNo);
  return { ...state, groups: [...kept, { groupNo, restSecs: rest }] };
}

function withSets(
  state: BuildState,
  index: number,
  change: (sets: FfiLinkDraftSet[]) => FfiLinkDraftSet[]
): BuildState {
  return {
    ...state,
    exercises: state.exercises.map((e, i) => (i === index ? { ...e, sets: change(e.sets) } : e)),
  };
}

/** A new set repeats the last one, the usual next set of a lift. */
export function addSet(state: BuildState, index: number): BuildState {
  return withSets(state, index, (sets) => {
    if (sets.length >= MAX_BUILD_SETS) return sets;
    const last = sets.at(-1);
    return [...sets, last ? { ...last, warmUp: false } : blankSet()];
  });
}

export function removeSet(state: BuildState, index: number, set: number): BuildState {
  return withSets(state, index, (sets) => sets.filter((_, i) => i !== set));
}

/** A change to one set: a field set to undefined is taken off it. */
type SetPatch = { [K in keyof FfiLinkDraftSet]?: FfiLinkDraftSet[K] | undefined };

export function updateSet(
  state: BuildState,
  index: number,
  set: number,
  patch: SetPatch
): BuildState {
  return withSets(state, index, (sets) =>
    sets.map((held, i) => {
      if (i !== set) return held;
      const next: Record<string, unknown> = { ...held, ...patch };
      for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
      return next as unknown as FfiLinkDraftSet;
    })
  );
}

/** Whether the workout holds at least one set, the least the engine takes. */
export function buildHasSets(state: BuildState): boolean {
  return state.exercises.some((e) => e.sets.length > 0);
}

/** The exercises and groups the engine is asked to write: every set a planned one. */
export function buildAsk(state: BuildState): {
  exercises: FfiLinkDraftExercise[];
  groups: FfiLinkDraftGroup[];
} {
  const exercises = state.exercises
    .filter((e) => e.sets.length > 0)
    .map((e): FfiLinkDraftExercise => {
      const out: FfiLinkDraftExercise = { category: e.category, sets: e.sets };
      if (e.name !== undefined) out.name = e.name;
      if (e.groupNo !== undefined) out.groupNo = e.groupNo;
      if (e.restSecs !== undefined) out.restSecs = e.restSecs;
      return out;
    });
  const groups = state.groups.map((g): FfiLinkDraftGroup => {
    const out: FfiLinkDraftGroup = { groupNo: g.groupNo };
    if (g.restSecs !== undefined) out.restSecs = g.restSecs;
    return out;
  });
  return { exercises, groups };
}

/** The builder's state for what the engine read: an entry's workout, or an empty one. */
export function buildFromRead(read: {
  name: string;
  exercises: readonly FfiLinkDraftExercise[];
  groups: readonly FfiLinkDraftGroup[];
  labels: readonly string[];
}): BuildState {
  return {
    name: read.name,
    exercises: read.exercises.map((e, i) => ({
      category: e.category,
      name: e.name,
      label: read.labels[i] ?? '',
      groupNo: e.groupNo,
      restSecs: e.restSecs,
      sets: e.sets,
    })),
    groups: read.groups.map((g) => ({ groupNo: g.groupNo, restSecs: g.restSecs })),
  };
}
