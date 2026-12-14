import { attemptTime } from './format';
import { queryValue, type Route } from './router';

/** The four views of a route's or a section's attempts. */
export type View = 'time' | 'spread' | 'delta' | 'overlay';
export const VIEWS: readonly View[] = ['time', 'spread', 'delta', 'overlay'];

/** The views a page offers: the overlay only where the phone lists the read it draws from. */
export const viewsOf = (overlay: boolean): readonly View[] =>
  overlay ? VIEWS : VIEWS.filter((view) => view !== 'overlay');

/** The view the address names, the over-time view when it names none of `views`. */
export const viewOf = (route: Route, views: readonly View[] = VIEWS): View => {
  const named = queryValue(route, 'view');
  return views.find((view) => view === named) ?? 'time';
};

/** The label of a spread bin: its time range and the attempts in it. */
export const binText = (low: number, high: number, count: number): string =>
  `${attemptTime(low)}–${attemptTime(high)}: ${count}`;

/** The plot's height in the hero row, which also holds the view switch and a side control. */
export const CHART_HEIGHT = 250;
