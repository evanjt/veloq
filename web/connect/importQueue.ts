// The files waiting in the import centre before Start: one queue for the page, which the import
// pane and a drop anywhere on the page both add to, so files dropped on another page are waiting
// when the import section opens. Adding keeps only the names the phone reads and remembers which
// names were turned away, for the pane to say so. Pure functions over a small store, so a test
// drives it without a browser.

import { useSyncExternalStore } from 'react';

import { isReadableName, type DroppedEntry } from './importFiles';

export type ImportQueue = {
  entries: readonly DroppedEntry[];
  /** The names the last addition held that the phone does not read. */
  refused: readonly string[];
};

export const EMPTY_QUEUE: ImportQueue = { entries: [], refused: [] };

const sameEntry = (a: DroppedEntry, b: DroppedEntry) =>
  a.path === b.path && a.file.size === b.file.size;

/** `queue` with the readable `dropped` added after it, a file already queued added once. */
export function queueAdded(queue: ImportQueue, dropped: readonly DroppedEntry[]): ImportQueue {
  const entries = [...queue.entries];
  const refused: string[] = [];
  for (const entry of dropped) {
    if (!isReadableName(entry.file.name)) refused.push(entry.file.name);
    else if (!entries.some((held) => sameEntry(held, entry))) entries.push(entry);
  }
  return { entries, refused };
}

/** `queue` without the entry under `path`. */
export const queueRemoved = (queue: ImportQueue, path: string): ImportQueue => ({
  entries: queue.entries.filter((entry) => entry.path !== path),
  refused: [],
});

let current: ImportQueue = EMPTY_QUEUE;
const listeners = new Set<() => void>();

/** Replace the page's queue. */
export function setImportQueue(next: ImportQueue): void {
  current = next;
  for (const listener of listeners) listener();
}

/** Add files to the page's queue. */
export const queueFiles = (dropped: readonly DroppedEntry[]) =>
  setImportQueue(queueAdded(current, dropped));

export const importQueue = (): ImportQueue => current;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The page's queue, drawn again whenever it changes. */
export const useImportQueue = (): ImportQueue =>
  useSyncExternalStore(subscribe, importQueue, importQueue);
