/**
 * Which links from outside the app may open, and for which athlete. The router
 * reads every system link through `openableSystemPath`, so the list of entry routes
 * and the athlete check live here, below the features that publish the routes.
 */

import type { Href } from 'expo-router';
import type { FitnessPlace } from '@/shared/app/fitnessEntry';
import { HISTORY_RANGE_PARAM } from '@/shared/app/historyRangeParam';
import { parseSystemLink, RECORDING_ENTRY_SCREEN } from '@/shared/app/systemLink';

/**
 * Whether an entry may open in the library signed in now: only when it names
 * that athlete. The tray can outlive the library it came from, when a wipe's
 * dismissal fails or a push lands before the previous athlete's token is
 * unregistered, and an entry that names nobody predates the stamp. Signed out,
 * nothing opens, whichever form the absence takes.
 */
export function isForSignedInAthlete(
  named: string | undefined,
  signedIn: string | null | undefined
): boolean {
  return !!signedIn && named === signedIn;
}

/**
 * Whether an entry stamped with a library id belongs to the library open now.
 * An id that could not be read opens nothing, on either side.
 */
export function isForOpenLibrary(
  named: string | undefined,
  open: string | null | undefined
): boolean {
  return !!open && named === open;
}

/**
 * The query parameter naming the athlete on the activity link the native
 * Android poster opens (`ActivityNotificationPoster.kt`).
 */
export const ACTIVITY_LINK_ATHLETE_PARAM = 'athlete';

function linkAthlete(query: string | undefined): string | undefined | null {
  let named: string | undefined | null = null;
  for (const pair of (query ?? '').split('&')) {
    const [key, value = ''] = pair.split('=');
    if (key !== ACTIVITY_LINK_ATHLETE_PARAM) continue;
    try {
      named = decodeURIComponent(value.replace(/\+/g, ' ')) || undefined;
    } catch {
      named = undefined;
    }
  }
  return named;
}

/**
 * The routes a link from outside the app may open: the screens a widget, a
 * notification, the sign-in callback or a test flow publishes, each one a
 * screen with its own way back. A sheet, the recording review and the login
 * screen are reached only from inside the app, and a sheet opened cold has no
 * request to answer and renders nothing.
 */
const ENTRY_ROUTES: readonly RegExp[] = [
  /^$/,
  /^(fitness|insights|map|plan)$/,
  /^(activity|route|recordings)\/[^/]+$/,
  /^section\/((history|laps)\/)?[^/]+$/,
  /^background-jobs\/[^/]+(\/runs\/[^/]+)?$/,
  RECORDING_ENTRY_SCREEN,
  /^(record|recordings|routes|plan)$/,
  /^oauth\/callback$/,
  /^(settings|account|about|display-settings|cache-settings|summary-card-settings)$/,
  /^(notification-settings|backup-settings|linked-devices|recording-data-fields|plan-settings)$/,
  // The Garmin key refusal notice, which opens the connector to replace the key.
  /^garmin-connector$/,
  // The watch screen, which reads and imports only on a tap.
  /^watch-import$/,
  // The page Health Connect's permission intents open, which MainActivity links to (no athlete).
  /^health-data$/,
];

/** The developer screens, which a link opens only for a developer. */
const DEVELOPER_ROUTES = /^(debug|dev-gallery|detection-preview|route-grouping-preview)$/;

/**
 * The deep link to open, or null to open the app where it is.
 *
 * Only a route the app publishes as an entry opens; a link to a sheet, the
 * recording review, the login screen or any route not on that list opens
 * nothing. The developer screens open only when `developer` holds, which the
 * caller decides from the unlocked debug switch or the development build.
 *
 * The native Android entry opens its activity by link rather than through the
 * tap handler, so the link carries the athlete and passes the same check. An
 * activity link that names another athlete, or names none after the parameter
 * is present, opens nothing; one without the parameter is the app's or a
 * widget's own and passes. A link to the retired summary route is checked the
 * same way and sent to the activity. A link to the retired health tab, whose
 * cards and charts the fitness tab now holds under the same chart names, is
 * sent to fitness with its query and, unless it names a page, the calendar
 * page. A chart it names still opens on the page that draws that chart.
 */
export function openableSystemPath(
  path: string,
  signedIn: string | null | undefined,
  developer = false
): string | null {
  const { route, screen } = parseSystemLink(path);
  const retiredHealth = /^training\/?(?:\?([^#]*))?(?:#.*)?$/.exec(route);
  if (retiredHealth) {
    const query = new URLSearchParams(retiredHealth[1] ?? '');
    if (!query.has('tab')) query.set('tab', 'calendar' satisfies FitnessPlace);
    return `/fitness?${query.toString()}`;
  }
  if (screen === 'sync-settings') return `/settings?${HISTORY_RANGE_PARAM}=1`;
  const link = /^(activity|summary)\/([^/?#]+)\/?(?:\?([^#]*))?(?:#.*)?$/.exec(route);
  if (!link) {
    if (ENTRY_ROUTES.some((entry) => entry.test(screen))) return path;
    return developer && DEVELOPER_ROUTES.test(screen) ? path : null;
  }
  const [, kind, id, query] = link;
  const named = linkAthlete(query);
  if (kind === 'summary') {
    return isForSignedInAthlete(named ?? undefined, signedIn) ? `/activity/${id}` : null;
  }
  if (named === null) return path;
  return isForSignedInAthlete(named, signedIn) ? path : null;
}

/**
 * The routes the app writes into its own notifications, each with the query parameters it names:
 * the tabs, Record and its list, the route list and Linked devices. Insights opens on a tab and
 * an insight card; the rest name none.
 */
const PUSH_TAP_ROUTES: ReadonlyMap<string, readonly string[]> = new Map([
  ['/', []],
  ['/fitness', []],
  ['/insights', ['tab', 'insightId']],
  ['/map', []],
  ['/routes', []],
  ['/record', []],
  ['/recordings', []],
  ['/linked-devices', []],
]);

/**
 * The route a push tap may open, or null. A route the app does not write into a notification
 * (a developer screen, a sheet, any other screen) opens nothing. The query keeps only the
 * parameters that route names, re-encoded, and the fragment is dropped, so a push cannot hand a
 * screen a parameter it does not read.
 */
export function pushTapRoute(path: string): string | null {
  const [beforeFragment = ''] = path.split('#', 1);
  const queryAt = beforeFragment.indexOf('?');
  const bare = queryAt < 0 ? beforeFragment : beforeFragment.slice(0, queryAt);
  const trimmed = bare.length > 1 ? bare.replace(/\/+$/, '') : bare;
  const named = PUSH_TAP_ROUTES.get(trimmed);
  if (!named) return null;
  const kept = new URLSearchParams(queryAt < 0 ? '' : beforeFragment.slice(queryAt + 1));
  const query = named
    .filter((key) => kept.has(key))
    .map((key) => `${key}=${encodeURIComponent(kept.get(key) ?? '')}`)
    .join('&');
  return query ? `${trimmed}?${query}` : trimmed;
}

/**
 * The pairing invitation Linked devices may start from, given the one its opening link carries.
 * A link or a push comes from outside the app and opens the screen in every build, so the code
 * it carries counts only where developer links open; the release build opens the screen without
 * it. Every way into the screen passes through this, a link, a notification's route and the
 * native intent alike.
 */
export function linkedDevicesInvite(code: unknown, developer: boolean): string | undefined {
  return developer && typeof code === 'string' ? code : undefined;
}

/**
 * A route that arrives as data (a push payload path, a stored pending route, a sheet's screen
 * name) typed as the router's `Href`. It is the one place a path the generated route list cannot
 * check crosses into a navigation call.
 */
export function routeFromData(
  route: string | { pathname: string; params?: Record<string, string | undefined> }
): Href {
  return route as Href;
}
