import { router, type Href } from 'expo-router';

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

export function navigateTab(path: Href): void {
  router.navigate(path);
}

/** Leaves the screen: pops when there is history, otherwise replaces to the Feed. */
export function goBack(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/** A route as a string, for a builder whose result is read as text as well as navigated to. */
export type RoutePath = Extract<Href, string>;
