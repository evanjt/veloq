/**
 * What the labels sheet offers while the athlete types.
 *
 * The engine owns the labels and compares them on a folded key, so case and spacing do not make
 * two. This only decides what to list: the library's labels the activity lacks that the typed text
 * narrows to, and the typed text itself as a new label when no label already folds to it.
 */

import { activities, type FfiLibraryLabel } from 'veloqrs';

import { openSheet } from '@/shared/app/sheetRequest';

interface LabelSheetModel {
  /** Library labels the activity does not carry, narrowed by the typed text, most used first. */
  suggestions: FfiLibraryLabel[];
  /** The typed text, offered as a label of its own, or null when a label already folds to it. */
  newLabel: string | null;
}

/**
 * Adds and removes labels on one activity. Each call is the engine's one write for it, and its answer
 * carries the engine's refusal when it has one.
 */
export function applyActivityLabels(activityId: string, add: string[], remove: string[]) {
  return activities.setActivityLabels([activityId], add, remove);
}

/** The key two spellings of one label share. */
function foldLabel(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function labelSheetModel(
  typed: string,
  library: readonly FfiLibraryLabel[],
  carried: readonly string[]
): LabelSheetModel {
  const wanted = foldLabel(typed);
  const held = new Set(carried.map(foldLabel));
  const known = new Set([...library.map((entry) => foldLabel(entry.label)), ...held]);
  return {
    suggestions: library.filter((entry) => {
      const key = foldLabel(entry.label);
      return !held.has(key) && key.includes(wanted);
    }),
    newLabel: wanted === '' || known.has(wanted) ? null : typed.trim().replace(/\s+/g, ' '),
  };
}

export interface ActivityLabelsSheetInput {
  activityId: string;
  /** The labels the activity carries now, in the order they were added. */
  labels: string[];
}

/** Opens the labels sheet. It answers true on Done and is cancelled when dragged away. */
export function openActivityLabelsSheet(input: ActivityLabelsSheetInput) {
  return openSheet('sheets/activity-labels', input);
}
