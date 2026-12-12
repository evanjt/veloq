/**
 * The screen an athlete asked for on the way in, opened once the root layout
 * has taken them to the tabs.
 *
 * The sign-in screen starts a session and the root layout decides when it
 * is safe to leave it, after the library's identity is settled. A button that
 * names a destination leaves it here rather than navigating, so the tab group
 * is under the screen when it opens and back returns to it.
 */

import type { RoutePath } from './navigation';

let pending: RoutePath | null = null;

export function setPostEntryRoute(route: RoutePath | null): void {
  pending = route;
}

/** The destination, once. A second call finds none. */
export function takePostEntryRoute(): RoutePath | null {
  const route = pending;
  pending = null;
  return route;
}
