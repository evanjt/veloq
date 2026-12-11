// What the Explore page lays out: the pair of figures, the scope in the address, the ask that
// names them, the points the answer places, a box over them and what a selection offers. The
// figures and the line are the engine's; this file chooses which rows become points and writes no
// figure of its own. No browser API, so a test drives it.

import type { ParseKeys } from 'i18next';

import { MAX_COMPARED, compareHref, writeSelection } from './compare';
import { wallSeconds } from './fitness';
import { bytesOf, type SportFamily } from './link';
import { boundsOf, periodQuery, preset, readPeriod, type Period } from './period';
import { queryValue, type Route } from './router';
import type { Methods } from './schema';

type Ask = Methods['fitness.activities']['params'];
export type Answer = Methods['fitness.activities']['result'];

/** The figures the read carries as columns. */
export type Figure = NonNullable<Ask['pair']>['x'];

/** The figures in the menu's order, each with its label and the unit its values are in. */
export const FIGURES: readonly { id: Figure; label: ParseKeys }[] = [
  { id: 'distance', label: 'connectPage.explore.figure.distance' },
  { id: 'movingTime', label: 'connectPage.explore.figure.movingTime' },
  { id: 'climb', label: 'connectPage.explore.figure.climb' },
  { id: 'load', label: 'connectPage.explore.figure.load' },
  { id: 'averageHeartRate', label: 'connectPage.explore.figure.averageHeartRate' },
  { id: 'maxHeartRate', label: 'connectPage.explore.figure.maxHeartRate' },
  { id: 'averagePower', label: 'connectPage.explore.figure.averagePower' },
  { id: 'normalisedPower', label: 'connectPage.explore.figure.normalisedPower' },
  { id: 'intensity', label: 'connectPage.explore.figure.intensity' },
  { id: 'efficiencyFactor', label: 'connectPage.explore.figure.efficiencyFactor' },
  { id: 'decoupling', label: 'connectPage.explore.figure.decoupling' },
  { id: 'averageSpeed', label: 'connectPage.explore.figure.averageSpeed' },
  { id: 'calories', label: 'connectPage.explore.figure.calories' },
];

/** What the x axis may be: a figure, or the start date, which draws a figure through time. */
export type Axis = Figure | 'date';

export const DEFAULT_X: Axis = 'distance';
export const DEFAULT_Y: Figure = 'load';
export const DEFAULT_PERIOD: Period = preset('last90Days');

const FAMILIES: readonly SportFamily[] = [
  'ride',
  'winter',
  'run',
  'water',
  'foot',
  'strength',
  'other',
];
export const SPORT_FAMILIES = FAMILIES;

export type ExploreChoices = {
  x: Axis;
  y: Figure;
  period: Period;
  families: SportFamily[];
};

const isFigure = (value: string | null): value is Figure =>
  FIGURES.some((figure) => figure.id === value);

const KEYS = ['x', 'y', 'range', 'from', 'to', 'families'];

/** The choices an address holds; anything missing or unknown is the default, and y never repeats x. */
export function exploreChoices(route: Route): ExploreChoices {
  const xValue = queryValue(route, 'x');
  const x: Axis = xValue === 'date' || isFigure(xValue) ? xValue : DEFAULT_X;
  const yValue = queryValue(route, 'y');
  let y: Figure = isFigure(yValue) ? yValue : DEFAULT_Y;
  if (y === x) y = x === DEFAULT_Y ? 'movingTime' : DEFAULT_Y;
  const named = (queryValue(route, 'families') ?? '').split(',');
  return {
    x,
    y,
    period: readPeriod((key) => queryValue(route, key)) ?? DEFAULT_PERIOD,
    families: named.filter((family): family is SportFamily =>
      (FAMILIES as readonly string[]).includes(family)
    ),
  };
}

/** The route with the choices written into its query; a default is left out and other keys stay. */
export function exploreQuery(route: Route, choices: ExploreChoices): Route {
  const query: [string, string][] = route.query.filter(([key]) => !KEYS.includes(key));
  if (choices.x !== DEFAULT_X) query.push(['x', choices.x]);
  if (choices.y !== DEFAULT_Y) query.push(['y', choices.y]);
  if (JSON.stringify(choices.period) !== JSON.stringify(DEFAULT_PERIOD)) {
    query.push(...periodQuery(choices.period));
  }
  if (choices.families.length > 0) query.push(['families', choices.families.join(',')]);
  return { ...route, query };
}

/** The ask for the choices: the period's window, the families, and the pair unless x is the date. */
export function exploreAsk(choices: ExploreChoices, now: Date): Ask {
  const { oldestTs, newestTs } = boundsOf(choices.period, now);
  return {
    startTs: oldestTs ?? 0,
    endTs:
      newestTs ??
      wallSeconds(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59)),
    sportFamilies: choices.families,
    pair: choices.x === 'date' ? null : { x: choices.x, y: choices.y },
  };
}

/** One activity placed at its two values. */
export type Point = {
  id: string;
  name: string;
  family: string;
  sport: string;
  /** Wall-clock start, `YYYY-MM-DDTHH:MM:SS`. */
  start: string;
  x: number;
  y: number;
};

/** The floats a column packs: little-endian 64-bit, NaN where the activity has none. */
export function column(text: string): Float64Array {
  const bytes = bytesOf(text);
  const view = new DataView(bytes.buffer);
  return Float64Array.from({ length: bytes.length / 8 }, (_, at) => view.getFloat64(at * 8, true));
}

/** The time a wall-clock start reads as when its digits are taken as UTC, as a date axis counts. */
const startTime = (start: string): number => Date.parse(`${start}Z`);

/**
 * The points an answer places for the pair, and how many activities carry no value for one of
 * the two and so draw none.
 */
export function decodePoints(
  answer: Answer,
  x: Axis,
  y: Figure
): { points: Point[]; noPair: number } {
  const xs = x === 'date' ? null : column(answer[x]);
  const ys = column(answer[y]);
  const points: Point[] = [];
  answer.ids.forEach((id, at) => {
    const px = xs ? (xs[at] ?? Number.NaN) : startTime(answer.startDateLocal[at] ?? '');
    const py = ys[at] ?? Number.NaN;
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;
    points.push({
      id,
      name: answer.names[at] ?? '',
      family: answer.families[at] ?? 'other',
      sport: answer.sports[at] ?? '',
      start: answer.startDateLocal[at] ?? '',
      x: px,
      y: py,
    });
  });
  return { points, noPair: answer.ids.length - points.length };
}

/** A box in data units; either corner may come first. */
export type Box = { x0: number; x1: number; y0: number; y1: number };

/** The ids of the points inside a box, edges included, in the points' order. */
export function boxSelection(points: readonly Point[], box: Box): string[] {
  const [x0, x1] = [Math.min(box.x0, box.x1), Math.max(box.x0, box.x1)];
  const [y0, y1] = [Math.min(box.y0, box.y1), Math.max(box.y0, box.y1)];
  return points.filter((p) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1).map((p) => p.id);
}

/** The selection after a drag: the box's ids, added to the held ones when `add` is set. */
export function applyBox(held: readonly string[], hit: readonly string[], add: boolean): string[] {
  return add ? [...held, ...hit.filter((id) => !held.includes(id))] : [...hit];
}

export type SortKey = 'name' | 'date' | 'x' | 'y';

/** The rows ordered by a column; a tie keeps the points' order. */
export function sortRows(points: readonly Point[], key: SortKey, dir: 'asc' | 'desc'): Point[] {
  const value = (p: Point): number | string =>
    key === 'name' ? p.name.toLowerCase() : key === 'date' ? p.start : p[key];
  const sign = dir === 'asc' ? 1 : -1;
  return points
    .map((p, at) => ({ p, at }))
    .sort((a, b) => {
      const [l, r] = [value(a.p), value(b.p)];
      return (l < r ? -sign : l > r ? sign : 0) || a.at - b.at;
    })
    .map(({ p }) => p);
}

/** What a selection offers: Compare for two to ten, Open in Activities for any, and the cap Compare names. */
export function selectionActions(ids: readonly string[]): {
  compare: string | null;
  compareLimit: number | null;
  activities: string | null;
} {
  const written = writeSelection(ids);
  return {
    compare: ids.length <= MAX_COMPARED ? compareHref(ids) : null,
    compareLimit: ids.length > MAX_COMPARED ? MAX_COMPARED : null,
    activities: written === null ? null : `#/activities?ids=${written}`,
  };
}
