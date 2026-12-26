import type { FfiWeekPlanChange } from 'veloqrs';

/** The last week plan change the athlete made, as the engine answered it. */
export interface LastChange {
  change: FfiWeekPlanChange;
  /** What it did, such as "Moved 6 entries". */
  label: string;
}

// Kept in memory only: it ends with the next change or when the app closes.
let last: LastChange | null = null;

export function setLastChange(change: FfiWeekPlanChange, label: string): void {
  last = { change, label };
}

export function getLastChange(): LastChange | null {
  return last;
}

/** A wipe, a restore or a change of library leaves nothing to undo. */
export function clearLastChange(): void {
  last = null;
}
