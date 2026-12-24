// The feed as a table: its columns, the sort over the rows held, the range
// presets, and the feed's state in the hash query. Pure, so a test drives it
// without a browser.

import type { ParseKeys } from 'i18next';

import { periodQuery, readPeriod, type Period } from './period';
import { queryValue, type Route } from './router';
import { nextOrder } from './tableOrder';
import { readIds, writeIds } from './compare';
import { FILTER_KEY } from './ui/filterText';
import { rootFontPx } from './ui/rootSize';
import {
  FEED_SORT_KEYS,
  type Card,
  type FeedFigure,
  type FeedFilters,
  type FeedFlag,
  type FeedSortChoice,
  type SportFamily,
} from './feedReads';

export type Row = Card;

export type ColumnKey =
  | 'date'
  | 'name'
  | 'sport'
  | 'distance'
  | 'time'
  | 'climb'
  | 'load'
  | 'hr'
  | 'power'
  | 'speed'
  | 'maxHr'
  | 'np'
  | 'intensity'
  | 'cadence'
  | 'calories'
  | 'temperature'
  | 'elapsed'
  | 'effort'
  | 'feel'
  | 'labels';

type Value = string | number | null | undefined;

/** A column of the feed table and the figure a row carries for it. */
export type FeedColumn = {
  key: ColumnKey;
  label: ParseKeys;
  numeric: boolean;
  value: (row: Row) => Value;
  /** The window width, in rem, from which the column is shown by default; none means never. */
  shownFromRem: number | null;
};

const figure = (
  key: ColumnKey,
  label: ParseKeys,
  value: (row: Row) => Value,
  shownFromRem: number | null = null
): FeedColumn => ({ key, label, numeric: true, value, shownFromRem });

/** The window widths, in rem, that add the climb column and then heart rate and power. */
const CLIMB_FROM_REM = 80;
const ALL_FROM_REM = 100;

/** Every figure a feed row carries, in the order the chooser lists them. */
export const COLUMNS: FeedColumn[] = [
  {
    key: 'name',
    label: 'connectPage.columns.name',
    numeric: false,
    value: (r) => r.name,
    shownFromRem: 0,
  },
  {
    key: 'date',
    label: 'connectPage.columns.date',
    numeric: false,
    value: (r) => r.startDateLocal,
    shownFromRem: 0,
  },
  {
    key: 'sport',
    label: 'connectPage.columns.sport',
    numeric: false,
    value: (r) => r.sportType,
    shownFromRem: 0,
  },
  figure('distance', 'connectPage.columns.distance', (r) => r.distance, 0),
  figure('time', 'connectPage.columns.time', (r) => r.movingTime, 0),
  figure('climb', 'connectPage.columns.climb', (r) => r.elevationGain, CLIMB_FROM_REM),
  figure('load', 'connectPage.columns.load', (r) => r.trainingLoad, 0),
  figure('hr', 'connectPage.columns.hr', (r) => r.avgHr, ALL_FROM_REM),
  figure('power', 'connectPage.columns.power', (r) => r.avgPower, ALL_FROM_REM),
  figure('speed', 'connectPage.builder.figures.averageSpeed', (r) => r.averageSpeed),
  figure('maxHr', 'connectPage.builder.figures.maxHeartRate', (r) => r.maxHr),
  figure('np', 'connectPage.builder.figures.normalisedPower', (r) => r.normalisedPower),
  figure('intensity', 'connectPage.builder.figures.intensity', (r) => r.intensity),
  figure('cadence', 'connectPage.builder.figures.cadence', (r) => r.cadence),
  figure('calories', 'connectPage.builder.figures.calories', (r) => r.calories),
  figure('temperature', 'connectPage.builder.figures.temperature', (r) => r.averageWeatherTemp),
  figure('elapsed', 'connectPage.builder.figures.elapsedTime', (r) => r.elapsedTime),
  figure('effort', 'connectPage.builder.figures.effort', (r) => r.effort),
  figure('feel', 'connectPage.builder.figures.feel', (r) => r.feel),
  {
    key: 'labels',
    label: 'connectPage.columns.labels',
    numeric: false,
    value: (r) => (r.labels ?? []).join(', '),
    shownFromRem: null,
  },
];

/**
 * The columns a window of this width hides by default. Every column stays in the chooser; the
 * width only decides which start shown: six below 80 rem, climb added from 80 rem, heart rate and
 * power from 100 rem, and the further figures never. The width is in pixels and `rootPx` is the
 * root font size, so a larger text size reaches each step at a wider window.
 */
export function defaultHiddenColumns(width: number, rootPx = 16): ColumnKey[] {
  const rems = width / rootPx;
  return COLUMNS.filter((c) => c.shownFromRem === null || rems < c.shownFromRem).map((c) => c.key);
}

/** The columns a window of this width shows by default. */
export function columnsForWidth(width: number, rootPx = 16): ColumnKey[] {
  const hidden = defaultHiddenColumns(width, rootPx);
  return COLUMNS.map((c) => c.key).filter((k) => !hidden.includes(k));
}

export type Sort = { column: ColumnKey; dir: 'asc' | 'desc' };

/** The columns the engine orders by, from its key table; sport has none. */
export const FEED_SORTABLE: readonly ColumnKey[] = COLUMNS.map((c) => c.key).filter(
  (key) => key in FEED_SORT_KEYS
);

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
  /** The shown columns in order, or null when the address names none and the browser's choice stands. */
  columns: ColumnKey[] | null;
  /** What the rows are grouped by; null for the flat table. */
  groupBy: 'label' | null;
  /** The stored-figure, sport, device and flag filters the builder holds. */
  filters: FeedFilters;
};

/** The filter list with nothing in it. */
export const NO_FILTERS: FeedFilters = {
  figures: [],
  sports: [],
  devices: [],
  flags: [],
  labels: [],
  importRun: null,
};

/** Every stored figure the engine narrows by, in the order the builder lists them. */
export const FEED_FIGURES: readonly FeedFigure[] = [
  'climb',
  'climbPerKm',
  'load',
  'intensity',
  'averageHeartRate',
  'maxHeartRate',
  'averagePower',
  'normalisedPower',
  'averageSpeed',
  'cadence',
  'calories',
  'temperature',
  'elapsedTime',
  'effort',
  'feel',
];

/** Every flag the engine narrows by, in the order the builder lists them. */
export const FEED_FLAGS: readonly FeedFlag[] = [
  'indoor',
  'hasPower',
  'hasHeartRate',
  'hasTrack',
  'hiddenFromHeatmap',
  'needsAttention',
  'labelled',
];

/**
 * One thing that narrows the feed, as the row draws it. A bound pair is one entry, so its chip
 * clears both of its bounds. Distances are in metres and durations in seconds. A sport family is
 * an entry too, though its chip is the sport choice above the row, which already shows it.
 */
export type Narrowing =
  | { kind: 'distance'; min: number | null; max: number | null }
  | { kind: 'duration'; min: number | null; max: number | null }
  | { kind: 'family'; family: SportFamily }
  | { kind: 'figure'; figure: FeedFigure; min: number | null; max: number | null }
  | { kind: 'sport'; value: string }
  | { kind: 'device'; value: string }
  | { kind: 'label'; value: string }
  | { kind: 'flag'; flag: FeedFlag; wanted: boolean }
  | { kind: 'importRun'; run: number };

/**
 * Everything in the query that narrows the feed, in the order the row draws it. The row, its chips
 * and its Clear all are drawn from this list alone, so none can disagree about whether anything
 * is set.
 */
export function narrowings(query: FeedQuery): Narrowing[] {
  const { filters } = query;
  const list: Narrowing[] = [];
  if (query.minDistance !== null || query.maxDistance !== null)
    list.push({ kind: 'distance', min: query.minDistance, max: query.maxDistance });
  if (query.minMovingTime !== null || query.maxMovingTime !== null)
    list.push({ kind: 'duration', min: query.minMovingTime, max: query.maxMovingTime });
  for (const family of query.families) list.push({ kind: 'family', family });
  for (const held of filters.figures)
    list.push({ kind: 'figure', figure: held.figure, min: held.min, max: held.max });
  for (const value of filters.sports) list.push({ kind: 'sport', value });
  for (const value of filters.devices) list.push({ kind: 'device', value });
  for (const value of filters.labels) list.push({ kind: 'label', value });
  for (const held of filters.flags)
    list.push({ kind: 'flag', flag: held.flag, wanted: held.wanted });
  if (filters.importRun !== null) list.push({ kind: 'importRun', run: filters.importRun });
  return list;
}

/** A figure bound in the address: empty or not a finite number reads as unset. */
function readFigureBound(text: string | undefined): number | null | undefined {
  if (text === undefined || text.trim() === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

function writeFilters(filters: FeedFilters): [string, string][] {
  const query: [string, string][] = [];
  if (filters.figures.length)
    query.push([
      'figures',
      filters.figures.map((f) => `${f.figure}:${f.min ?? ''}:${f.max ?? ''}`).join(','),
    ]);
  if (filters.sports.length)
    query.push(['sports', filters.sports.map(encodeURIComponent).join(',')]);
  if (filters.devices.length)
    query.push(['devices', filters.devices.map(encodeURIComponent).join(',')]);
  if (filters.labels.length)
    query.push(['labels', filters.labels.map(encodeURIComponent).join(',')]);
  if (filters.flags.length)
    query.push(['flags', filters.flags.map((f) => `${f.flag}:${f.wanted ? 1 : 0}`).join(',')]);
  if (filters.importRun !== null) query.push(['importRun', String(filters.importRun)]);
  return query;
}

function readNames(text: string | null): string[] {
  const names: string[] = [];
  for (const part of (text ?? '').split(',')) {
    if (part === '') continue;
    let name: string;
    try {
      name = decodeURIComponent(part);
    } catch {
      continue;
    }
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

function readFilters(get: (key: string) => string | null): FeedFilters {
  const figures: FeedFilters['figures'] = [];
  for (const part of (get('figures') ?? '').split(',')) {
    const [name, low, high] = part.split(':');
    const figure = FEED_FIGURES.find((f) => f === name);
    const min = readFigureBound(low);
    const max = readFigureBound(high);
    if (!figure || min === undefined || max === undefined) continue;
    if (min === null && max === null) continue;
    if (figures.some((held) => held.figure === figure)) continue;
    figures.push({ figure, min, max });
  }
  const flags: FeedFilters['flags'] = [];
  for (const part of (get('flags') ?? '').split(',')) {
    const [name, wanted] = part.split(':');
    const flag = FEED_FLAGS.find((f) => f === name);
    if (!flag || (wanted !== '0' && wanted !== '1')) continue;
    if (flags.some((held) => held.flag === flag)) continue;
    flags.push({ flag, wanted: wanted === '1' });
  }
  const run = Number(get('importRun'));
  return {
    figures,
    sports: readNames(get('sports')),
    devices: readNames(get('devices')),
    flags,
    labels: readNames(get('labels')),
    importRun: get('importRun') !== null && Number.isSafeInteger(run) && run > 0 ? run : null,
  };
}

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

/** The columns the window at its current width shows by default. */
export function viewportColumns(): ColumnKey[] {
  return columnsForWidth(globalThis.innerWidth || 1440, rootFontPx());
}

/** Whether two column lists hold the same columns in the same order. */
export const sameColumns = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((key, at) => key === b[at]);

/**
 * The feed's state as hash query pairs; a default is not written. The shown columns are written
 * only when they differ from `defaults`, the set the window's width shows.
 */
export function feedQuery(
  state: FeedQuery,
  defaults: readonly ColumnKey[] = viewportColumns()
): [string, string][] {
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
  if (state.columns && !sameColumns(state.columns, defaults))
    query.push(['columns', state.columns.join(',')]);
  if (state.groupBy === 'label') query.push(['group', 'label']);
  query.push(...writeFilters(state.filters));
  return query;
}

/** The shown columns named in the address: known ones in their order, null when none is left. */
function readColumns(text: string | null): ColumnKey[] | null {
  const keys = COLUMNS.map((c) => c.key);
  const named: ColumnKey[] = [];
  for (const part of (text ?? '').split(',')) {
    const key = keys.find((k) => k === part);
    if (key && !named.includes(key)) named.push(key);
  }
  return named.length ? named : null;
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
    columns: readColumns(get('columns')),
    groupBy: get('group') === 'label' ? 'label' : null,
    filters: readFilters(get),
  };
}
