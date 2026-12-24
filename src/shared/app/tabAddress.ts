/**
 * Which addresses open one of the tabs, as opposed to a stack screen over them. The navigation
 * wrappers ask it when a tab is opened over a stack screen, and the insight links when they leave
 * an open sheet, so the answer is held in one place.
 */

/** The tabs' own screens, by their first path segment; the feed is the empty segment. */
const TAB_SEGMENTS: ReadonlySet<string> = new Set(['', 'fitness', 'insights', 'map', 'settings']);

/** The screen a target opens, without the parameters that place it on that screen. */
export function screenOf(target: string): string {
  const query = target.indexOf('?');
  return query < 0 ? target : target.slice(0, query);
}

/**
 * Whether a path opens one of the tabs rather than a stack screen over them. A tab's screen is
 * not pushed over an open sheet: back from it does not return to the sheet.
 */
export function opensTab(path: string): boolean {
  return TAB_SEGMENTS.has(screenOf(path).split('/')[1] ?? '');
}
