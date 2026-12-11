// The one owner of what a saved view is compared and ordered by: an address in its canonical form,
// so an address that differs from the open view's only in a default key, an empty key or the order
// of its keys is the same view, and the list's order after a move. Pure, so a test drives it
// without a browser.

import { isAnalysisScreen, readScope, writeScope } from './scope';
import { parse, write } from './router';

export type SavedView = { id: string; name: string; address: string; position: number };

/** The address as the page would write it: defaults and empty keys left out, keys in a fixed order. */
export function canonicalAddress(address: string): string {
  const route = parse(address);
  const scoped = isAnalysisScreen(route.screen) ? writeScope(route, readScope(route)) : route;
  const query = scoped.query
    .filter(([, value]) => value !== '')
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : x > y ? 1 : 0) : a < b ? -1 : 1));
  return write({ ...scoped, query });
}

/** Whether two addresses are the same page state. */
export const sameAddress = (a: string, b: string): boolean =>
  canonicalAddress(a) === canonicalAddress(b);

/** The view whose address the page is at, or null when it is at none. */
export function viewAt(views: readonly SavedView[], address: string): SavedView | null {
  return views.find((view) => sameAddress(view.address, address)) ?? null;
}

/** Whether the page has left the address of the view opened from the list. */
export const viewChanged = (open: SavedView | null, address: string): boolean =>
  open !== null && !sameAddress(open.address, address);

/** The ids in the order after `id` moves by `by` places, held within the list; the same list when it cannot move. */
export function movedIds(ids: readonly string[], id: string, by: number): string[] {
  const from = ids.indexOf(id);
  if (from < 0) return [...ids];
  const to = Math.min(ids.length - 1, Math.max(0, from + by));
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}
