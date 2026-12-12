// The selection the Label dialog is open on. The bulk action of any table sets it and one host,
// mounted with the shell, draws the dialog, so the Activities table and the map's list share it.

import { useSyncExternalStore } from 'react';

/** The activities being labelled and the labels each carries, or null when the rows do not say. */
export type LabelTarget = {
  ids: readonly string[];
  carried: readonly (readonly string[])[] | null;
};

let held: LabelTarget | null = null;
const listeners = new Set<() => void>();

function publish(next: LabelTarget | null) {
  held = next;
  for (const listener of [...listeners]) listener();
}

/** Open the Label dialog on a selection. */
export function openLabelDialog(target: LabelTarget): void {
  publish(target);
}

/** Close the Label dialog. */
export function closeLabelDialog(): void {
  publish(null);
}

/** The selection the dialog is open on now, or null while it is closed. */
export function currentLabelTarget(): LabelTarget | null {
  return held;
}

/** The selection the dialog is open on, or null while it is closed. */
export function useLabelTarget(): LabelTarget | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => held
  );
}
