// What the Volume page lays out: the bucket, measure, view, period and sport families in the
// address, the ask for them, the rows, stacks and running lines the answer's figures make, and the
// days a bucket opens to. The totals are the engine's; this file places them and adds none. No
// browser API, so a test drives it.

import { wallSeconds } from './fitness';
import { feedPageAsk, type SportFamily } from './link';
import { boundsOf, periodQuery, preset, readPeriod, type Period } from './period';
import { queryValue, type Route } from './router';
import type { Methods } from './schema';

type Ask = Methods['fitness.totals']['params'];
export type Answer = Methods['fitness.totals']['result'];
export type Figures = Answer['buckets'][number]['total'];
export type Bucket = Ask['bucket'];

export const BUCKETS: readonly Bucket[] = ['week', 'month', 'year'];

/** The figures a bucket carries, in the menu's order. */
export const MEASURES = ['time', 'distance', 'climb', 'load', 'count'] as const;
export type Measure = (typeof MEASURES)[number];

export const VIEWS = ['bars', 'cumulative'] as const;
export type View = (typeof VIEWS)[number];

export const SPORT_FAMILIES: readonly SportFamily[] = [
  'ride',
  'winter',
  'run',
  'water',
  'foot',
  'strength',
  'other',
];

export const DEFAULT_BUCKET: Bucket = 'month';
export const DEFAULT_MEASURE: Measure = 'time';
export const DEFAULT_VIEW: View = 'bars';
export const DEFAULT_PERIOD: Period = preset('last12Months');

export type VolumeChoices = {
  bucket: Bucket;
  measure: Measure;
  view: View;
  period: Period;
  families: SportFamily[];
};

const KEYS = ['bucket', 'measure', 'view', 'range', 'from', 'to', 'families'];

const oneOf = <T extends string>(all: readonly T[], value: string | null, fallback: T): T =>
  all.find((each) => each === value) ?? fallback;

/** The choices an address holds; anything missing or unknown is the default. */
export function volumeChoices(route: Route): VolumeChoices {
  const named = (queryValue(route, 'families') ?? '').split(',');
  return {
    bucket: oneOf(BUCKETS, queryValue(route, 'bucket'), DEFAULT_BUCKET),
    measure: oneOf(MEASURES, queryValue(route, 'measure'), DEFAULT_MEASURE),
    view: oneOf(VIEWS, queryValue(route, 'view'), DEFAULT_VIEW),
    period: readPeriod((key) => queryValue(route, key)) ?? DEFAULT_PERIOD,
    families: SPORT_FAMILIES.filter((family) => named.includes(family)),
  };
}

/** The route with the choices written into its query; a default is left out and other keys stay. */
export function volumeQuery(route: Route, choices: VolumeChoices): Route {
  const query: [string, string][] = route.query.filter(([key]) => !KEYS.includes(key));
  if (choices.bucket !== DEFAULT_BUCKET) query.push(['bucket', choices.bucket]);
  if (choices.measure !== DEFAULT_MEASURE) query.push(['measure', choices.measure]);
  if (choices.view !== DEFAULT_VIEW) query.push(['view', choices.view]);
  if (JSON.stringify(choices.period) !== JSON.stringify(DEFAULT_PERIOD)) {
    query.push(...periodQuery(choices.period));
  }
  if (choices.families.length > 0) query.push(['families', choices.families.join(',')]);
  return { ...route, query };
}

/** The ask for the choices: the period's window, the bucket and the families. */
export function volumeAsk(choices: VolumeChoices, now: Date): Ask {
  const { oldestTs, newestTs } = boundsOf(choices.period, now);
  return {
    startTs: oldestTs ?? 0,
    endTs:
      newestTs ??
      wallSeconds(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59)),
    bucket: choices.bucket,
    sportFamilies: choices.families,
  };
}

/** The figure of a bucket's totals a measure names. */
export function measureValue(figures: Figures, measure: Measure): number {
  switch (measure) {
    case 'time':
      return figures.movingSeconds;
    case 'distance':
      return figures.metres;
    case 'climb':
      return figures.climbMetres;
    case 'load':
      return figures.load;
    default:
      return figures.count;
  }
}

/** One bucket as a row: its first day, whether it is still growing, its total and each family's figures. */
export type VolumeRow = {
  day: string;
  partial: boolean;
  total: Figures;
  cells: ReadonlyMap<string, Figures>;
};

export function volumeRows(answer: Answer): VolumeRow[] {
  return answer.buckets.map((bucket) => ({
    day: bucket.startDay,
    partial: bucket.partial,
    total: bucket.total,
    cells: new Map(bucket.cells.map((cell) => [cell.family, cell.figures])),
  }));
}

/** The families the answer's cells name, in the order they first appear. */
export function familiesOf(answer: Answer): string[] {
  return [...new Set(answer.buckets.flatMap((bucket) => bucket.cells.map((cell) => cell.family)))];
}

/** One stacked series: a family's figure for the measure in each bucket, zero where it has none. */
export function stackSeries(
  answer: Answer,
  measure: Measure
): { family: string; values: number[] }[] {
  return familiesOf(answer).map((family) => ({
    family,
    values: answer.buckets.map((bucket) => {
      const cell = bucket.cells.find((each) => each.family === family);
      return cell ? measureValue(cell.figures, measure) : 0;
    }),
  }));
}

export type SortKey = 'date' | 'count' | 'time' | 'distance' | 'climb' | 'load';

const SORT_MEASURE: Record<Exclude<SortKey, 'date'>, Measure> = {
  count: 'count',
  time: 'time',
  distance: 'distance',
  climb: 'climb',
  load: 'load',
};

/** The rows ordered by a column; a tie keeps the answer's order. */
export function sortRows(
  rows: readonly VolumeRow[],
  key: SortKey,
  dir: 'asc' | 'desc'
): VolumeRow[] {
  const value = (row: VolumeRow): number | string =>
    key === 'date' ? row.day : measureValue(row.total, SORT_MEASURE[key]);
  const sign = dir === 'asc' ? 1 : -1;
  return rows
    .map((row, at) => ({ row, at }))
    .sort((a, b) => {
      const [l, r] = [value(a.row), value(b.row)];
      return (l < r ? -sign : l > r ? sign : 0) || a.at - b.at;
    })
    .map(({ row }) => row);
}

/**
 * The per-year running totals as lines over the days of the year. A line holds its last total
 * between the days the answer carries, is zero before its first day and ends at its last.
 */
export function runningLines(
  years: Answer['cumulative'],
  measure: Measure
): { days: number[]; years: { year: number; values: (number | null)[] }[] } {
  const days = [...new Set(years.flatMap((year) => year.days.map((day) => day.dayOfYear)))].sort(
    (a, b) => a - b
  );
  return {
    days,
    years: years.map((year) => {
      const first = year.days[0]?.dayOfYear ?? Infinity;
      const last = year.days[year.days.length - 1]?.dayOfYear ?? -Infinity;
      return {
        year: year.year,
        values: days.map((day) => {
          if (day > last) return null;
          if (day < first) return 0;
          const held = [...year.days].reverse().find((entry) => entry.dayOfYear <= day);
          return held ? measureValue(held.figures, measure) : 0;
        }),
      };
    }),
  };
}

const dayMs = (day: string): number => Date.parse(`${day}T00:00:00Z`);
const dayText = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const DAY_MS = 86_400_000;

/** The days, inclusive, a bucket that starts on `startDay` covers, kept to the ask's window. */
export function bucketRange(
  startDay: string,
  bucket: Bucket,
  ask: Pick<Ask, 'startTs' | 'endTs'>
): { from: string; to: string } {
  const start = new Date(dayMs(startDay));
  const end =
    bucket === 'week'
      ? dayMs(startDay) + 6 * DAY_MS
      : bucket === 'month'
        ? Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)
        : Date.UTC(start.getUTCFullYear(), 11, 31);
  const [first, last] = [dayText(ask.startTs * 1000), dayText(ask.endTs * 1000)];
  const [from, to] = [startDay, dayText(end)];
  return { from: from < first ? first : from, to: to > last ? last : to };
}

/** The first page of the feed for the days of a bucket and the families the page counts. */
export function bucketFeedAsk(
  range: { from: string; to: string },
  families: SportFamily[]
): Methods['feed.page']['params'] {
  return feedPageAsk(
    {
      families,
      needle: '',
      oldestTs: dayMs(range.from) / 1000,
      newestTs: dayMs(range.to) / 1000 + 86_399,
    },
    0
  );
}

/** The Activities address under the same days and families as an opened bucket. */
export function bucketActivitiesHref(
  range: { from: string; to: string },
  families: readonly SportFamily[]
): string {
  const query = [`from=${range.from}`, `to=${range.to}`];
  if (families.length > 0) query.push(`sport=${families.join(',')}`);
  return `#/activities?${query.join('&')}`;
}
