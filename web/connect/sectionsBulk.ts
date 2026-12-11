// The sections table's bulk writes without a screen: when Merge is on, the batch that retires
// the chosen sections and the batch that takes it back, and how a click on the map's line
// changes the chosen set. Pure, so a test drives it without a browser.

import type { Write } from './useBatch';

/** A merge takes exactly two sections: the one kept and the one that leaves. */
export const MERGE_COUNT = 2;

export type MergeAvailability =
  { enabled: true; reason: null } | { enabled: false; reason: 'needTwo' | 'tooMany' };

/** Whether Merge can act on this many chosen rows, and when it cannot, which way it falls short. */
export function mergeAvailability(count: number): MergeAvailability {
  if (count === MERGE_COUNT) return { enabled: true, reason: null };
  return { enabled: false, reason: count < MERGE_COUNT ? 'needTwo' : 'tooMany' };
}

/** One delete per chosen section, in the order chosen. */
export function retireWrites(ids: readonly string[]): Write[] {
  return ids.map((id) => ({ method: 'section.delete', params: { id } }));
}

/** The writes that put the retired sections back: one restore each. */
export function retireUndoWrites(ids: readonly string[]): Write[] {
  return ids.map((id) => ({ method: 'section.restore', params: { id } }));
}

/** The chosen set after a click on a section's line in the map: the id leaves it or joins it. */
export function toggleChosen(chosen: readonly string[], id: string): string[] {
  return chosen.includes(id) ? chosen.filter((held) => held !== id) : [...chosen, id];
}
