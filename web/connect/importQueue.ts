// The files waiting in the import centre before Start: one queue for the page, which the import
// pane and a drop anywhere on the page both add to, so files dropped on another page are waiting
// when the import section opens. Adding keeps only the names the phone reads and remembers which
// names were turned away, for the pane to say so. A strength session document is held apart, alone:
// one that arrives with anything else is left out, and the queue says it wants it on its own. A lone
// FIT file sent from the workouts is such a document too. Pure functions over a small store, so a test
// drives it without a browser.

import { useSyncExternalStore } from 'react';

import {
  isFitName,
  isFolderIndex,
  isReadableName,
  isStrengthName,
  type DroppedEntry,
} from './importFiles';

export type ImportQueue = {
  entries: readonly DroppedEntry[];
  /** The names the last addition held that the phone does not read. */
  refused: readonly string[];
  /** The one strength document waiting, while nothing else is queued. */
  document: DroppedEntry | null;
  /** A strength document was left out for arriving with other files. */
  apart: boolean;
};

export const EMPTY_QUEUE: ImportQueue = {
  entries: [],
  refused: [],
  document: null,
  apart: false,
};

const sameEntry = (a: DroppedEntry, b: DroppedEntry) =>
  a.path === b.path && a.file.size === b.file.size;

/**
 * `queue` with the readable `dropped` added after it, a file already queued added once. A strength
 * document is a loose file; a `.json` or `.csv` inside a folder is an index the folder's rides go
 * with.
 */
function queueAdded(
  queue: ImportQueue,
  dropped: readonly DroppedEntry[],
  isDocument: (name: string) => boolean = isStrengthName
): ImportQueue {
  const entries = [...queue.entries];
  const refused: string[] = [];
  const documents: DroppedEntry[] = [];
  for (const entry of dropped) {
    if (isDocument(entry.file.name) && !entry.path.includes('/')) documents.push(entry);
    else if (!isReadableName(entry.file.name) && !isFolderIndex(entry))
      refused.push(entry.file.name);
    else if (!entries.some((held) => sameEntry(held, entry))) entries.push(entry);
  }
  const [first] = documents;
  if (first) {
    const alone = documents.length === 1 && entries.length === 0 && refused.length === 0;
    return { entries, refused, document: alone ? first : null, apart: !alone };
  }
  const crowded = queue.document !== null && entries.length > 0;
  return { entries, refused, document: crowded ? null : queue.document, apart: crowded };
}

/** `queue` without the entry under `path`. */
export const queueRemoved = (queue: ImportQueue, path: string): ImportQueue => ({
  entries: queue.entries.filter((entry) => entry.path !== path),
  refused: [],
  document: queue.document,
  apart: false,
});

/**
 * `queue` without the entries `sent` names, matched by identity: what was added while those were
 * being read into an archive stays queued for the next Start.
 */
export const queueSent = (queue: ImportQueue, sent: readonly DroppedEntry[]): ImportQueue => ({
  entries: queue.entries.filter((entry) => !sent.includes(entry)),
  refused: [],
  document: queue.document,
  apart: false,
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

/**
 * Add files chosen or dropped on the workouts, where one FIT file alone is a planned workout
 * rather than a recorded activity.
 */
export function queueWorkoutFiles(dropped: readonly DroppedEntry[]): void {
  const lone = dropped.length === 1;
  setImportQueue(
    queueAdded(current, dropped, (name) => isStrengthName(name) || (lone && isFitName(name)))
  );
}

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
