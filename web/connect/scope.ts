// The one owner of an analysis scope: the period, an optional comparison period and the sport that
// the analysis pages share through the address. Pure, so a test drives it without a browser.
// A page reads the scope it uses and writes only what it changed; every other scope key in the
// address is carried, so going to a page that ignores a key and back keeps it.

import { FITNESS_PERIOD } from './fitness';
import { periodQuery, readPeriod, type Period } from './period';
import type { Route } from './router';
import { queryValue } from './router';

/** The screens that read the scope, in the sidebar's order. */
export const ANALYSIS_SCREENS = ['fitness', 'insights', 'zones'] as const;

/** The sports the scope names; the first is the default and stays out of the address. */
export const SCOPE_SPORTS = ['Ride', 'Run', 'Swim'] as const;
export type ScopeSport = (typeof SCOPE_SPORTS)[number];

export const DEFAULT_PERIOD: Period = FITNESS_PERIOD;

export type Scope = {
  period: Period;
  /** The period the main one is set against, or none. */
  compare: Period | null;
  sport: ScopeSport;
};

const COMPARE_KEYS = { range: 'cmpRange', from: 'cmpFrom', to: 'cmpTo' } as const;
const PERIOD_KEYS = ['range', 'from', 'to'];
const SCOPE_KEYS = [...PERIOD_KEYS, ...Object.values(COMPARE_KEYS), 'sport'];

const samePeriod = (a: Period, b: Period) => JSON.stringify(a) === JSON.stringify(b);

/** Whether a screen reads the analysis scope. */
export const isAnalysisScreen = (screen: string): boolean =>
  (ANALYSIS_SCREENS as readonly string[]).includes(screen);

/** The scope an address holds; anything missing or unknown is the default. */
export function readScope(route: Route): Scope {
  const sport = queryValue(route, 'sport');
  return {
    period: readPeriod((key) => queryValue(route, key)) ?? DEFAULT_PERIOD,
    compare: readPeriod((key) => {
      const named = COMPARE_KEYS[key as keyof typeof COMPARE_KEYS];
      return named === undefined ? null : queryValue(route, named);
    }),
    sport: (SCOPE_SPORTS as readonly string[]).includes(sport ?? '')
      ? (sport as ScopeSport)
      : SCOPE_SPORTS[0],
  };
}

/** The route with `scope` written into its query, a default left out and other keys untouched. */
export function writeScope(route: Route, scope: Scope): Route {
  const query: [string, string][] = route.query.filter(([key]) => !SCOPE_KEYS.includes(key));
  if (!samePeriod(scope.period, DEFAULT_PERIOD)) query.push(...periodQuery(scope.period));
  for (const [key, value] of periodQuery(scope.compare)) {
    query.push([COMPARE_KEYS[key as keyof typeof COMPARE_KEYS], value]);
  }
  if (scope.sport !== SCOPE_SPORTS[0]) query.push(['sport', scope.sport]);
  return { ...route, query };
}

/**
 * The address of `to` holding the scope `from` holds, when both are analysis pages; any other
 * pair is `to` as given.
 */
export function carryScope(from: Route, to: Route): Route {
  if (!isAnalysisScreen(from.screen) || !isAnalysisScreen(to.screen)) return to;
  return writeScope(to, readScope(from));
}
