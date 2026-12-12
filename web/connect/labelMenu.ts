// The Label menu of a selection: each library label with a mark for on all, on some or on none of
// the selected activities, the choices the athlete makes, and the one write they become.

import type { Edit } from './routesEdits';

/** The most activities one label write takes; the link refuses more. */
export const MAX_LABEL_ACTIVITIES = 10_000;

/** How many of the selected activities carry a label. `unknown` when the rows do not say. */
export type Mark = 'all' | 'some' | 'none' | 'unknown';

/** What the athlete chose for a label: on every selected activity, off every one, or untouched. */
export type Choice = 'on' | 'off' | null;

/** The mark of each label, from the labels each selected activity carries. */
export function marksOf(
  carried: readonly (readonly string[])[] | null,
  labels: readonly string[]
): Map<string, Mark> {
  const marks = new Map<string, Mark>();
  for (const label of labels) {
    if (carried === null) {
      marks.set(label, 'unknown');
      continue;
    }
    const count = carried.filter((held) => held.includes(label)).length;
    marks.set(label, count === 0 ? 'none' : count === carried.length ? 'all' : 'some');
  }
  return marks;
}

/**
 * The choice a click on a label gives next. A label on none or on all goes to the other end and
 * back to untouched; one on some goes on, then off, then back to untouched.
 */
export function nextChoice(mark: Mark, choice: Choice): Choice {
  if (mark === 'all') return choice === null ? 'off' : null;
  if (choice === null) return 'on';
  return choice === 'on' && mark !== 'unknown' ? 'off' : null;
}

/**
 * The write the choices make: labels chosen on that not every activity carries are added, labels
 * chosen off that some activity carries are removed, and a label left untouched, such as one on
 * some of the selection, is not named. Null when nothing would change.
 */
export function labelsEdit(
  activityIds: readonly string[],
  marks: ReadonlyMap<string, Mark>,
  choices: ReadonlyMap<string, Choice>,
  typed: readonly string[]
): Edit | null {
  const add: string[] = [];
  const remove: string[] = [];
  for (const [label, choice] of choices) {
    const mark = marks.get(label) ?? 'none';
    if (choice === 'on' && mark !== 'all') add.push(label);
    if (choice === 'off' && mark !== 'none') remove.push(label);
  }
  for (const label of typed) {
    const name = label.trim();
    if (name !== '' && !add.includes(name) && !marks.has(name)) add.push(name);
  }
  if (activityIds.length === 0 || (add.length === 0 && remove.length === 0)) return null;
  return { kind: 'labels', activityIds: [...activityIds], add, remove };
}

/** Why the Label action is off for this many activities, or null while it can run. */
export const labelLimitReached = (count: number): boolean => count > MAX_LABEL_ACTIVITIES;
