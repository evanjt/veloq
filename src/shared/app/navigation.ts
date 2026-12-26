import { router, type Href } from 'expo-router';
import { navigationRef } from 'expo-router/build/global-state/navigationRef';
import { opensTab } from './tabAddress';

/**
 * Navigation wrappers over Expo Router. Each takes an `Href`, the generated route type, and passes
 * it through unchanged, so a route no file under `src/app` declares fails to compile at the call.
 *
 * Use these instead of `router.push(path as never)` or `router.push(path)`. A route that
 * arrives as data crosses one named function that returns `Href`, never a cast at the call.
 *
 * No navigation fires a haptic, since a press that only navigates is never felt. A press and a
 * redirect open a screen through the same `navigateTo` and leave it through the same `goBack`.
 *
 * Every back goes through `goBack`. A screen a cold link or a replace left as the stack root has
 * nothing to pop, and `router.back()` there dispatches an action nothing handles, so the control
 * does nothing. A back always leaves the screen, so with no history it goes to the Feed.
 */
export function navigateTo(path: Href): void {
  router.push(path);
}

export function replaceTo(path: Href): void {
  router.replace(path);
}

/**
 * Ends a flow at `path`: pops back to it when it is in history, so nothing the flow pushed stays
 * beneath it, and replaces the current screen with it when it is not.
 */
export function returnTo(path: Href): void {
  router.dismissTo(path);
}

/** The root route that draws a live session, whichever sport its address names. */
const LIVE_SESSION_ROUTE = 'recording/[type]';

/**
 * Brings the live session to the front from outside it: a pill, the app lock, a notification
 * button. A live screen already in the stack is popped to, so a second one never stacks over it,
 * and with none a push opens it. `returnTo` is not for this: with no live screen in the stack it
 * would replace the screen the press came from.
 */
export function returnToLiveSession(path: Href): void {
  const open =
    navigationRef.isReady() &&
    (navigationRef.getRootState()?.routes ?? []).some((route) => route.name === LIVE_SESSION_ROUTE);
  if (open) router.dismissTo(path);
  else router.push(path);
}

/** The root route that holds the tab group, which every tab address resolves into. */
const TAB_GROUP_ROUTE = '(tabs)';

/**
 * Whether the tab group is the focused root route, so nothing is stacked over it. Before the
 * navigator is ready nothing is, so the group counts as in front and a tab is opened as it was.
 */
function tabGroupInFront(): boolean {
  if (!navigationRef.isReady()) return true;
  const root = navigationRef.getRootState();
  return root?.routes[root.index]?.name === TAB_GROUP_ROUTE;
}

/** The path an address names, without the params that place it on that screen. */
function pathnameOf(path: Href): string {
  return typeof path === 'string' ? path : path.pathname;
}

/**
 * Opens a tab. With the tab group in front the tab is chosen on it, as the bar chooses one. With a
 * stack screen or a sheet over the group, `navigate` would stack a second group over the first: the
 * tab's filters, search and map position would be lost, and back would return to the screen the
 * tab was opened from. A tab address there ends the screens over the group already in the stack
 * instead. An address that opens a stack screen is not a tab, so it is navigated to as before.
 */
export function navigateTab(path: Href): void {
  if (tabGroupInFront() || !opensTab(pathnameOf(path))) router.navigate(path);
  else returnTo(path);
}

const screenBacks: Array<() => void> = [];

/**
 * Names what a back control does while a screen is in front that owns its own back, as Android's
 * system back does for a map sheet: `router.back()` there pops only the sheet and leaves the card
 * on screen. The newest one runs. Returns the call that takes it away.
 */
export function registerScreenBack(action: () => void): () => void {
  screenBacks.push(action);
  return () => {
    const at = screenBacks.lastIndexOf(action);
    if (at >= 0) screenBacks.splice(at, 1);
  };
}

/** Leaves the screen: pops when there is history, otherwise replaces to the Feed. */
export function goBack(): void {
  const owned = screenBacks.at(-1);
  if (owned) owned();
  else if (router.canGoBack()) router.back();
  else router.replace('/');
}

/** A route as a string, for a builder whose result is read as text as well as navigated to. */
export type RoutePath = Extract<Href, string>;
