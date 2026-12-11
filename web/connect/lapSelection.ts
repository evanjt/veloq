// The laps an activity page has chosen and the range they stand for: one
// range from the first sample of the first lap to the last of the last when the
// laps run on from one another, and no range when they do not. The range, the
// chosen laps and their order are kept in the address. Pure, so a test drives it.

import type { IndexRange } from './charts/scale';
import { parseOrder, queryValue, withQuery, type Ordering, type Route } from './router';

export const LAP_COLUMNS = ['time', 'distance', 'power', 'heartRate', 'pace'] as const;
export type LapColumn = (typeof LAP_COLUMNS)[number];

/** Lap positions are the keys: the zero-based place in the activity's laps, as text. */
export const lapKey = (at: number) => String(at);

/**
 * The one range the chosen laps cover. A single lap is its own range, and
 * laps with nothing between them join into one. Laps with a lap left out
 * between them, or a lap that carries no samples, give no range: the engine
 * answers a range of samples, and one drawn across a gap is not a figure of
 * those laps.
 */
export function lapsRange(
  portions: readonly (IndexRange | undefined)[],
  chosen: readonly string[]
): IndexRange | null {
  const places = chosen
    .map(Number)
    .filter((at) => Number.isInteger(at) && at >= 0 && at < portions.length)
    .sort((a, b) => a - b);
  if (places.length === 0) return null;
  for (let at = 1; at < places.length; at++) {
    if (places[at] !== (places[at - 1] ?? 0) + 1) return null;
  }
  const first = portions[places[0] ?? 0];
  const last = portions[places[places.length - 1] ?? 0];
  if (!first || !last) return null;
  return { from: first.from, to: last.to };
}

/**
 * The spans the chosen laps cover, one for each run of laps that follow one
 * another, in ride order. Laps with a lap left out between them stay apart, so
 * each is lit on its own and no figure is drawn across the gap; a lap with no
 * samples or one that is not there is left out.
 */
export function lapSpans(
  portions: readonly (IndexRange | undefined)[],
  chosen: readonly string[]
): IndexRange[] {
  const places = [...new Set(chosen.map(Number))]
    .filter((at) => Number.isInteger(at) && at >= 0 && at < portions.length && portions[at])
    .sort((a, b) => a - b);
  const spans: IndexRange[] = [];
  let previous = -2;
  for (const at of places) {
    const portion = portions[at] as IndexRange;
    const open = spans[spans.length - 1];
    if (open && at === previous + 1) open.to = portion.to;
    else spans.push({ from: portion.from, to: portion.to });
    previous = at;
  }
  return spans;
}

const writeLaps = (keys: readonly string[]) => (keys.length > 0 ? keys.join('.') : null);

/** The laps a route holds as chosen; anything that is not a lap place is dropped. */
export function readLaps(route: Route): string[] {
  const text = queryValue(route, 'laps');
  if (!text) return [];
  return [...new Set(text.split('.').filter((part) => /^\d+$/.test(part)))];
}

/** The brushed range a route holds, or null. */
export function readRange(route: Route): IndexRange | null {
  const match = /^(\d+)-(\d+)$/.exec(queryValue(route, 'range') ?? '');
  if (!match) return null;
  const from = Number(match[1]);
  const to = Number(match[2]);
  return from <= to ? { from, to } : null;
}

/** The route with the chosen laps and the brushed range written; none removes the key. */
export function writeSelection(
  route: Route,
  state: { laps: readonly string[]; range: IndexRange | null }
): Route {
  return withQuery(route, {
    laps: writeLaps(state.laps),
    range: state.range ? `${state.range.from}-${state.range.to}` : null,
  });
}

const UNSORTED: Ordering<LapColumn> = { column: 'time', descending: false };

/** The order the route holds for the laps table, or null for the order they were ridden. */
export function readLapOrder(route: Route): Ordering<LapColumn> | null {
  const held = parseOrder(queryValue(route, 'sort-laps'), LAP_COLUMNS, UNSORTED);
  return held === UNSORTED ? null : held;
}

/** The route with the laps table's order written; null removes it. */
export function writeLapOrder(route: Route, order: Ordering<LapColumn> | null): Route {
  return withQuery(route, {
    'sort-laps': order ? `${order.column}:${order.descending ? 'desc' : 'asc'}` : null,
  });
}
