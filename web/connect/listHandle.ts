// The page's primary list, as the shell's key handler drives it. A table registers a handle
// while it is mounted, so `j`, `k`, the arrows and Enter work as soon as a list shows, with
// nothing focused. The newest mounted table is the one driven.

import type { KeyAction } from './router';

export type ListHandle = {
  /** Focus the list and move its active row; the first step lands on the first row. */
  step: (direction: 'next' | 'previous') => void;
  /** Open the active row. */
  open: () => void;
};

const mounted: ListHandle[] = [];

/** Register a list; the returned function removes it. */
export function registerList(handle: ListHandle): () => void {
  mounted.push(handle);
  return () => {
    const at = mounted.indexOf(handle);
    if (at >= 0) mounted.splice(at, 1);
  };
}

/** Send a list key to the primary list. False when no list is mounted. */
export function driveList(action: 'next' | 'previous' | 'open'): boolean {
  const handle = mounted[mounted.length - 1];
  if (!handle) return false;
  if (action === 'open') handle.open();
  else handle.step(action);
  return true;
}

/** True when nothing holds focus, so a list key is the page's and not a control's. */
function idle(target: { tagName?: string } | null | undefined): boolean {
  const tag = target?.tagName?.toUpperCase();
  return !tag || tag === 'BODY' || tag === 'HTML';
}

/**
 * Hand a `step` or `open` key action to the primary list. It acts only with nothing focused:
 * a focused list moves itself, and a focused button or link keeps its own Enter.
 */
export function driveListKey(
  action: KeyAction,
  target: { tagName?: string } | null | undefined
): boolean {
  if (!idle(target)) return false;
  if (action.do === 'step') return driveList(action.step);
  if (action.do === 'open') return driveList('open');
  return false;
}

export type NeighbourHandle = {
  /** Open the activity listed after this one, which is the older; false when there is none. */
  older: () => boolean;
  /** Open the activity listed before this one, which is the newer; false when there is none. */
  newer: () => boolean;
};

let neighbours: NeighbourHandle | null = null;

/** Register the page that steps through the feed one activity at a time; the returned function removes it. */
export function registerNeighbours(handle: NeighbourHandle): () => void {
  neighbours = handle;
  return () => {
    if (neighbours === handle) neighbours = null;
  };
}

/**
 * Send `j` or `k` to the page that steps through the feed, taking the keys from the list: `j`
 * goes to the older activity, as it goes down a list, and `k` to the newer. An arrow is left to
 * scroll the page. It acts only with nothing focused, and answers false when no page has
 * registered or there is no activity that way, so the key falls through to a list.
 */
export function driveNeighbourKey(
  key: string,
  action: KeyAction,
  target: { tagName?: string } | null | undefined
): boolean {
  if (!neighbours || action.do !== 'step' || !idle(target)) return false;
  if (key === 'j') return neighbours.older();
  if (key === 'k') return neighbours.newer();
  return false;
}
