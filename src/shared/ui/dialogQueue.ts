/**
 * What `dialog.ts` has raised and what is on screen. A queue of its own, with no import beyond
 * React, so the host and the test presenter can read it without loading the app lock. It holds
 * transient drawing state only, never a fact the engine owns.
 */

import { useSyncExternalStore } from 'react';

export type DialogButtonRole = 'cancel' | 'default' | 'destructive';

export interface DialogButton {
  text: string;
  role: DialogButtonRole;
  onPress?: (() => unknown) | undefined;
}

export interface DialogSpec {
  title: string;
  message?: string | undefined;
  /** Empty for a notice with no button of its own: the host draws its close. */
  buttons: DialogButton[];
  /** A decision the app cannot go on without: back and the scrim do nothing. */
  required: boolean;
  /** What back and a scrim tap do. */
  onDismiss?: (() => void) | undefined;
}

interface DialogState {
  current: DialogSpec | null;
  /** Raised but not yet shown: one is shown at a time, and the lock cover holds them all. */
  pending: DialogSpec[];
}

let state: DialogState = { current: null, pending: [] };
const listeners = new Set<(next: DialogState) => void>();

function getState(): DialogState {
  return state;
}

function setState(
  patch: Partial<DialogState> | ((prev: DialogState) => Partial<DialogState>)
): void {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  for (const listener of [...listeners]) listener(state);
}

function subscribe(listener: (next: DialogState) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDialogs<T>(select: (s: DialogState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state));
}
useDialogs.getState = getState;
useDialogs.setState = setState;
useDialogs.subscribe = subscribe;
