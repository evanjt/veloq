// The live strength session as the browser follows it. The engine holds the
// session and decides every change; this builds the asks the link accepts and
// reads the countdown off the focus state the phone answered.

import { parseDecimalInput } from '@/shared/format/decimalInput';

import type { Methods } from './schema';

export type LiveAnswer = Methods['strength.live']['result'];
export type LiveEdit = Methods['strength.liveEdit']['params']['edit'];
type Kind = LiveEdit['kind'];

/** An edit of one kind with only the fields that kind reads. */
export function liveEdit(kind: Kind, fields: Partial<Omit<LiveEdit, 'kind'>> = {}): LiveEdit {
  return {
    kind,
    exercise: null,
    set: null,
    to: null,
    groupNo: null,
    category: null,
    name: null,
    value: null,
    text: null,
    flag: null,
    ...fields,
  };
}

/** The write that ends a set with the count done: reps, or seconds for a timed set. */
export const completeSet = (exercise: number, set: number, value: number | null = null): LiveEdit =>
  liveEdit('completeSet', { exercise, set, value });

/** The write that takes a tick back. */
export const reopenSet = (exercise: number, set: number): LiveEdit =>
  liveEdit('reopenSet', { exercise, set });

/**
 * What a set counts: seconds when it has a planned time and no reps, reps otherwise. The cell,
 * the current-set card and the confirm box all read this one choice.
 */
export function setCount(set: { reps: number | null; durationSecs: number | null }): {
  timed: boolean;
  value: number | null;
} {
  const timed = set.reps === null && set.durationSecs !== null;
  return { timed, value: timed ? set.durationSecs : set.reps };
}

/** The write for a value typed into the count or weight cell, in the athlete's unit. */
export function typedSet(
  exercise: number,
  set: number,
  field: 'reps' | 'duration' | 'weight',
  value: number | null
): LiveEdit {
  const kind =
    field === 'reps' ? 'setReps' : field === 'duration' ? 'setDuration' : 'setWeightEntered';
  return liveEdit(kind, { exercise, set, value });
}

/** The live session as the top bar names it: the current exercise and the set on view. */
export type LiveNow = {
  exercise: string | null;
  set: number | null;
  of: number | null;
  warmUp: boolean;
};

/** What the phone records now, or null when no session is live. */
export function liveNow(answer: LiveAnswer | undefined): LiveNow | null {
  const session = answer?.session ?? null;
  if (session === null) return null;
  const current = answer?.focus?.current ?? null;
  const exercise =
    session.currentExercise === null ? undefined : session.exercises[session.currentExercise];
  return {
    exercise: exercise?.displayName ?? null,
    set: current ? current.setNumber : null,
    of: current ? current.setCount : null,
    warmUp: current?.warmUp ?? false,
  };
}

/** Whole seconds left of the running rest, never below zero; null when none runs. */
export function restRemaining(focus: LiveAnswer['focus'], nowSeconds: number): number | null {
  if (!focus || focus.phase !== 'rest' || focus.restEndsAt === null) return null;
  return Math.max(0, Math.ceil(focus.restEndsAt - nowSeconds));
}

/**
 * Whole seconds of the running rest: left when it has an end, never below zero, and elapsed
 * since it began when it has none. Null outside a rest.
 */
export function restSeconds(focus: LiveAnswer['focus'], nowSeconds: number): number | null {
  if (!focus || focus.phase !== 'rest') return null;
  if (focus.restEndsAt !== null) return Math.max(0, Math.ceil(focus.restEndsAt - nowSeconds));
  if (focus.restStartedAt === null) return 0;
  return Math.max(0, Math.floor(nowSeconds - focus.restStartedAt));
}

/** What a typed field holds: empty clears, a number is kept, anything else is refused (undefined). */
export function typedValue(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = parseDecimalInput(trimmed);
  return value !== null && value >= 0 ? value : undefined;
}
