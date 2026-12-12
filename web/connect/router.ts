// The connect page's address: `location.hash` read and written as a path and a
// query, the paths one for one with the phone's own. Pure, so a test drives it
// without a browser.

import { LIBRARY_PAGE_SECTIONS } from './library';
import { rememberList } from './listMemory';

/** Paths that take no identifier. */
const PLAIN = new Set([
  'activities',
  'compare',
  'map',
  'routes',
  'sections',
  'fitness',
  'insights',
  'explore',
  'curves',
  'volume',
  'zones',
  'periods',
  'strength',
  'exercises',
  'recordings',
  'workouts',
  'live',
  'detection',
]);

/** Paths that name one thing. */
const WITH_ID = new Set(['activity', 'recording', 'route', 'section', 'exercise', 'workout']);

/**
 * Paths that take an optional identifier: the screen under settings is free text the phone names,
 * and the calendar's is the month on view.
 */
const OPTIONAL_ID = new Set(['settings', 'calendar']);

/** Settings, whose retired sections now open in the Library. */
const SETTINGS = 'settings';

/** The Library page's sections are a closed set, so a section it does not have is not found. */
const LIBRARY = 'library';

/**
 * Settings sections that became Library sections. Each opens its section with the query it is
 * fixed to placed first; any other query the address gives follows.
 */
const MOVED_SETTINGS = new Map<string, { id: string; fixed: [string, string][] }>([
  ['import-export', { id: 'import', fixed: [] }],
  ['backup-settings', { id: 'backup', fixed: [] }],
  ['cache-settings', { id: 'status', fixed: [] }],
  ['garmin-settings', { id: 'sources', fixed: [['selected', 'garmin']] }],
  ['profile-settings', { id: 'sources', fixed: [['selected', 'intervals']] }],
]);

/** The screen an address no page is built for shows. Its id is the address as given, without the `#`. */
const NOT_FOUND = 'notfound';

/**
 * Retired addresses. Each opens the screen it has now, with the query it is
 * fixed to placed first; any other query the address gives follows.
 */
const RETIRED = new Map<string, { screen: string; fixed: [string, string][] }>([
  ['feed', { screen: 'activities', fixed: [] }],
  ['best-efforts', { screen: 'curves', fixed: [] }],
]);

/**
 * The tabs Fitness had. Each view moved to the page that owns it, so an address naming one opens
 * that page with the query it is fixed to placed first; the period and sport it carried stay.
 */
const FITNESS_TABS = new Map<string, { screen: string; fixed: [string, string][] }>([
  ['overview', { screen: 'fitness', fixed: [] }],
  ['calendar', { screen: 'calendar', fixed: [['view', 'year']] }],
  ['performance', { screen: 'curves', fixed: [] }],
  ['trends', { screen: 'fitness', fixed: [] }],
]);

export type Route = { screen: string; id: string | null; query: [string, string][] };

export const FEED: Readonly<Route> = Object.freeze({ screen: 'activities', id: null, query: [] });

const decode = (text: string): string | null => {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
};

/** A hash as a route. An address no page is built for is the not-found page, which keeps the address. */
export function parse(hash: string): Route {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  if (text === '' || text === '/') return { ...FEED, query: [] };
  const [path, search] = splitOnce(text, '?');
  const parts = path.split('/');
  if (parts[0] !== '' || parts.length < 2) return notFound(text);
  const named = parts[1] ?? '';
  const retired = RETIRED.get(named);
  const screen = retired?.screen ?? named;
  const rest = parts.slice(2).map(decode);
  if (rest.includes(null) || rest.length > 1) return notFound(text);
  const moved = screen === SETTINGS ? MOVED_SETTINGS.get(rest[0] ?? '') : undefined;
  const id = moved ? moved.id : rest[0] || null;
  if (WITH_ID.has(screen)) {
    if (!id) return notFound(text);
  } else if (screen === LIBRARY) {
    if (id && !LIBRARY_PAGE_SECTIONS.has(id)) return notFound(text);
  } else if (!OPTIONAL_ID.has(screen)) {
    if (!PLAIN.has(screen) || id) return notFound(text);
  }
  // A query the router cannot decode is dropped on its own; the path it came with is kept.
  const given = decodeQuery(search) ?? [];
  const tab = screen === 'fitness' ? given.find(([name]) => name === 'tab')?.[1] : undefined;
  const handed = FITNESS_TABS.get(tab ?? '');
  const fixed = handed?.fixed ?? moved?.fixed ?? retired?.fixed ?? [];
  const fixedNames = fixed.map(([name]) => name);
  // A retired address and a handed-over tab leave no `tab` behind.
  const dropped = handed || retired ? [...fixedNames, 'tab'] : fixedNames;
  const kept = given.filter(([name]) => !dropped.includes(name));
  return {
    screen: moved ? LIBRARY : (handed?.screen ?? screen),
    id,
    query: [...fixed, ...kept],
  };
}

function notFound(text: string): Route {
  return { screen: NOT_FOUND, id: text, query: [] };
}

/** The query pairs, or null when one of them cannot be decoded. */
function decodeQuery(search: string): [string, string][] | null {
  const query: [string, string][] = [];
  for (const pair of search ? search.split('&') : []) {
    const [key, value = ''] = splitOnce(pair, '=');
    const name = decode(key);
    const given = decode(value);
    if (name === null || given === null || name === '') return null;
    query.push([name, given]);
  }
  return query;
}

function splitOnce(text: string, mark: string): [string, string] {
  const at = text.indexOf(mark);
  return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)];
}

/** A route as a hash, in the order its query was given. */
export function write(route: Route): string {
  if (route.screen === NOT_FOUND) return `#${route.id ?? ''}`;
  const path = `#/${route.screen}${route.id ? `/${encodeURIComponent(route.id)}` : ''}`;
  if (route.query.length === 0) return path;
  const query = route.query
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
  return `${path}?${query}`;
}

export type Ordering<C extends string> = { column: C; descending: boolean };

/** A table's order as read from a query value `column:asc|desc`; anything else is the fallback. */
export function parseOrder<C extends string>(
  text: string | null,
  columns: readonly C[],
  fallback: Ordering<C>
): Ordering<C> {
  const [column, direction] = (text ?? '').split(':');
  const known = columns.find((candidate) => candidate === column);
  if (known === undefined || (direction !== 'asc' && direction !== 'desc')) return fallback;
  return { column: known, descending: direction === 'desc' };
}

/** A table's order as a query value; null for the default, which is not written. */
export function formatOrder<C extends string>(
  order: Ordering<C>,
  fallback: Ordering<C>
): string | null {
  if (order.column === fallback.column && order.descending === fallback.descending) return null;
  return `${order.column}:${order.descending ? 'desc' : 'asc'}`;
}

/** Whether an address is another screen, or another thing on the same screen, than the one held. */
export function leavesPage(from: Route, to: Route): boolean {
  return from.screen !== to.screen || from.id !== to.id;
}

/** A route's query value, or null. */
export function queryValue(route: Route, key: string): string | null {
  return route.query.find(([name]) => name === key)?.[1] ?? null;
}

/**
 * The route with each key in `changes` set, or removed when its value is
 * null. A key already in the query keeps its place; a new one goes last. Every
 * page keeps its filter and selection in the hash through this and `go`.
 */
export function withQuery(route: Route, changes: Record<string, string | null>): Route {
  const query: [string, string][] = [];
  for (const [key, value] of route.query) {
    if (!(key in changes)) query.push([key, value]);
    else if (changes[key] !== null) query.push([key, changes[key] as string]);
  }
  for (const [key, value] of Object.entries(changes)) {
    if (value !== null && !route.query.some(([name]) => name === key)) query.push([key, value]);
  }
  return { ...route, query };
}

/** Pages that list rows and keep one row's preview open in the query. */
const LISTS = new Set(['activities', 'routes', 'sections', 'recordings']);

/**
 * Where Escape goes. It dismisses the innermost transient layer and never
 * leaves a page: on a list it clears the compare selection first, then the
 * open preview, keeping the filters. Null when an inner handler already took
 * the key, on a full detail page, or when nothing is open.
 */
export function escapeTarget(route: Route, defaultPrevented: boolean): Route | null {
  if (defaultPrevented || !LISTS.has(route.screen)) return null;
  for (const key of ['ids', 'id', 'selected']) {
    if (route.query.some(([name]) => name === key)) return withQuery(route, { [key]: null });
  }
  return null;
}

/** Point the address at a route; the hash change redraws. */
export function go(route: Route): void {
  const hash = write(route);
  rememberList(hash);
  location.hash = hash;
}

/** Point the address at a route without adding a history entry, for a cursor that moves by key. */
export function replaceRoute(route: Route): void {
  const hash = write(route);
  rememberList(hash);
  history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/**
 * What the page shows for a hash. The hash applies only while the link is
 * connected; in any other state the page shows its own pane, and the route
 * last applied is held for when the link is connected again.
 */
export function resolve(
  linkState: string,
  hash: string,
  held: Route | null
): { shown: Route | null; held: Route | null } {
  if (linkState !== 'connected') return { shown: null, held };
  const route = parse(hash);
  return { shown: route, held: route };
}

/** The hash to restore when the link connects: the one held, else the one in the address bar. */
export function restore(held: Route | null, hash: string): string {
  return held ? write(held) : write(parse(hash));
}

/**
 * The route Escape goes to: an open activity returns to the feed, and on any
 * other page the open selection, the open card or the previewed id is cleared,
 * in that order.
 */
export function closeDetailRoute(route: Route): Route {
  if (route.screen === 'activity') return FEED;
  const has = (name: string) => route.query.some(([key]) => key === name);
  if (has('ids')) return withQuery(route, { ids: null });
  if (has('card')) return withQuery(route, { card: null });
  return withQuery(route, { id: null });
}

export type Press = {
  key: string;
  target?: { tagName?: string; isContentEditable?: boolean } | null;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
};

export type KeyAction =
  | { do: 'digit'; digit: number }
  | { do: 'palette' }
  | { do: 'closeDetail' }
  | { do: 'help' }
  | { do: 'step'; step: 'next' | 'previous' }
  | { do: 'open' };

/** True when the target takes typed text, so a bare key belongs to it and not to a shortcut. */
export function inField(target: Press['target']): boolean {
  const tag = target?.tagName?.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!target?.isContentEditable;
}

/**
 * What a key does. Nothing at all while a text field has focus, or with a
 * modifier held, so the browser's own shortcuts and typing are left alone.
 * With `shortcuts` off, a key that types a character does nothing either, so
 * only Escape, Enter and the arrows act (WCAG 2.1.4).
 */
export function keyAction(press: Press, shortcuts = true): KeyAction | null {
  if (press.ctrlKey || press.metaKey || press.altKey || inField(press.target)) return null;
  if (press.key === 'Escape') return { do: 'closeDetail' };
  if (press.key === 'ArrowDown') return { do: 'step', step: 'next' };
  if (press.key === 'ArrowUp') return { do: 'step', step: 'previous' };
  if (press.key === 'Enter') return { do: 'open' };
  if (!shortcuts) return null;
  if (/^[0-9]$/.test(press.key)) return { do: 'digit', digit: Number(press.key) };
  if (press.key === '/') return { do: 'palette' };
  if (press.key === '?') return { do: 'help' };
  if (press.key === 'j') return { do: 'step', step: 'next' };
  if (press.key === 'k') return { do: 'step', step: 'previous' };
  return null;
}
