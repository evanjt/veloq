// The feed as a table: its columns, the sort over the rows held, the range
// presets, and the feed's state in the hash query. Pure, so a test drives it
// without a browser.

import type { ParseKeys } from 'i18next';

import { periodQuery, readPeriod, type Period } from './period';
import { queryValue, type Route } from './router';
import { nextOrder } from './tableOrder';
import { readIds, writeIds } from './compare';
import { FILTER_KEY } from './ui/filterText';
import type { Card } from './feedReads';
import type { FeedSortChoice, SportFamily } from './link';

export type Row = Card;

export type ColumnKey =
  'date' | 'name' | 'sport' | 'distance' | 'time' | 'climb' | 'load' | 'hr' | 'power';

type Value = string | number | null | undefined;

export const COLUMNS: {
  key: ColumnKey;
  label: ParseKeys;
  numeric: boolean;
  value: (row: Row) => Value;
}[] = [
  {
    key: 'date',
    label: 'connectPage.columns.date',
    numeric: false,
    value: (r) => r.startDateLocal,
  },
  { key: 'name', label: 'connectPage.columns.name', numeric: false, value: (r) => r.name },
  { key: 'sport', label: 'connectPage.columns.sport', numeric: false, value: (r) => r.sportType },
  {
    key: 'distance',
    label: 'connectPage.columns.distance',
    numeric: true,
    value: (r) => r.distance,
  },
  { key: 'time', label: 'connectPage.columns.time', numeric: true, value: (r) => r.movingTime },
  {
    key: 'climb',
    label: 'connectPage.columns.climb',
    numeric: true,
    value: (r) => r.elevationGain,
  },
  { key: 'load', label: 'connectPage.columns.load', numeric: true, value: (r) => r.trainingLoad },
  { key: 'hr', label: 'connectPage.columns.hr', numeric: true, value: (r) => r.avgHr },
  { key: 'power', label: 'connectPage.columns.power', numeric: true, value: (r) => r.avgPower },
];

const NARROW_COLUMNS: readonly ColumnKey[] = ['date', 'name', 'sport', 'distance', 'time', 'load'];

/** The window widths, in rem, that add the climb column and then every column. */
const CLIMB_FROM_REM = 80;
const ALL_FROM_REM = 100;

/**
 * The columns a window of this width shows by default: six below 80 rem, climb added from 80 rem,
 * every column from 100 rem. The width is in pixels and `rootPx` is the root font size, so a larger
 * text size reaches each step at a wider window.
 */
export function columnsForWidth(width: number, rootPx = 16): ColumnKey[] {
  const rems = width / rootPx;
  if (rems >= ALL_FROM_REM) return COLUMNS.map((c) => c.key);
  if (rems >= CLIMB_FROM_REM)
    return COLUMNS.map((c) => c.key).filter((k) => NARROW_COLUMNS.includes(k) || k === 'climb');
  return [...NARROW_COLUMNS];
}

export type Sort = { column: ColumnKey; dir: 'asc' | 'desc' };

/** The columns the engine orders by; sport, heart rate and power have no engine key. */
export const FEED_SORTABLE: readonly ColumnKey[] = [
  'date',
  'name',
  'distance',
  'time',
  'climb',
  'load',
];

/** The order the engine serves with no sort asked for. */
const DEFAULT_SORT: Sort = { column: 'date', dir: 'desc' };

/** The order the feed holds: the chosen sort, else newest first. */
export const feedOrder = (sort: Sort | null): Sort => sort ?? DEFAULT_SORT;

/**
 * The sort a click on a column head asks for: a name opens A to Z, every
 * other column largest or newest first, and a second click reverses. The
 * default order is held as no sort.
 */
export function nextFeedSort(sort: Sort | null, column: ColumnKey): Sort | null {
  const current = feedOrder(sort);
  const next = nextOrder(
    { column: current.column, descending: current.dir === 'desc' },
    column,
    column !== 'name'
  );
  const dir = next.descending ? 'desc' : 'asc';
  return next.column === DEFAULT_SORT.column && dir === DEFAULT_SORT.dir
    ? null
    : { column: next.column, dir };
}

/** The sort the engine is asked for, or null for a column it cannot order by. */
export function feedSortChoice(sort: Sort | null): FeedSortChoice | null {
  return sort && FEED_SORTABLE.includes(sort.column) ? (sort as FeedSortChoice) : null;
}

export type FeedQuery = {
  range: Period | null;
  families: SportFamily[];
  sort: Sort | null;
  id: string | null;
  /** The rows being compared; two to four, or none. */
  ids: string[];
  /** The text the table's filter holds. */
  search: string;
  /** Inclusive distance bounds in metres, null when unset. */
  minDistance: number | null;
  maxDistance: number | null;
  /** Inclusive moving time bounds in seconds, null when unset. */
  minMovingTime: number | null;
  maxMovingTime: number | null;
};

/** The hash keys of the four bounds, each in metres or seconds whatever unit the athlete reads. */
const BOUND_KEYS = ['minDistance', 'maxDistance', 'minMovingTime', 'maxMovingTime'] as const;

/** A bound written in the hash; anything but a positive finite number reads as unset. */
function readBound(text: string | null): number | null {
  if (text === null || text.trim() === '') return null;
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? value : null;
}

const FAMILY_KEYS: readonly string[] = [
  'ride',
  'run',
  'winter',
  'water',
  'foot',
  'strength',
  'other',
];

/** The feed's state as hash query pairs; a default is not written. */
export function feedQuery(state: FeedQuery): [string, string][] {
  const query: [string, string][] = [];
  query.push(...periodQuery(state.range));
  if (state.families.length) query.push(['sport', state.families.join(',')]);
  if (state.sort) query.push(['sort', `${state.sort.column}:${state.sort.dir}`]);
  if (state.id) query.push(['id', state.id]);
  const ids = writeIds(state.ids);
  if (ids) query.push(['ids', ids]);
  if (state.search.trim() !== '') query.push([FILTER_KEY, state.search]);
  for (const key of BOUND_KEYS) {
    const bound = state[key];
    if (bound !== null) query.push([key, String(bound)]);
  }
  return query;
}

/** The feed's state in a route's query; anything unknown reads as the default. */
export function readFeedQuery(route: Route): FeedQuery {
  const get = (key: string) => queryValue(route, key);
  const [column, dir] = (get('sort') ?? '').split(':');
  const known = COLUMNS.some((c) => c.key === column);
  return {
    range: readPeriod(get),
    families: (get('sport') ?? '')
      .split(',')
      .filter((f): f is SportFamily => FAMILY_KEYS.includes(f)),
    sort: known && (dir === 'asc' || dir === 'desc') ? { column: column as ColumnKey, dir } : null,
    id: get('id'),
    ids: (() => {
      const ids = readIds(get('ids'));
      return ids.length >= 2 ? ids : [];
    })(),
    search: get(FILTER_KEY) ?? '',
    minDistance: readBound(get('minDistance')),
    maxDistance: readBound(get('maxDistance')),
    minMovingTime: readBound(get('minMovingTime')),
    maxMovingTime: readBound(get('maxMovingTime')),
  };
}

/**
 * The id selected after a step through the loaded rows. It stops at either
 * end; with nothing selected, or a row no longer loaded, it lands on the first.
 */
export function selectionAfter(
  ids: readonly string[],
  current: string | null,
  step: 'next' | 'previous'
): string | null {
  if (ids.length === 0) return null;
  const at = current === null ? -1 : ids.indexOf(current);
  if (at < 0) return ids[0] ?? null;
  const to = Math.min(ids.length - 1, Math.max(0, at + (step === 'next' ? 1 : -1)));
  return ids[to] ?? null;
}
