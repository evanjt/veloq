// What the routes and sections pages draw of a selected row beyond its facts:
// the performance chart's points, the attempts table's order and the history
// ledger's rows. Pure, so a test drives it without a browser. The engine
// computes every figure; this only places and orders what it answered.

import type { CurveBandPoint } from './charts/Chart';
import { floatsOf } from './link';
import type { Period } from './period';
import type { FfiTrendBandPoint, Methods } from './schema';
import { askOf, SECTION_PERIOD } from './sectionDetail';

export type Performance = Methods['section.performance']['result'];
export type ChartPoint = Performance['chartData']['points'][number];
export type History = Methods['section.history']['result'];
export type RouteAttempts = Methods['route.attempts']['result'];
export type Histogram = Methods['route.attempts']['result']['histograms']['forward'];
export type Curves = NonNullable<Performance['curves']>;

/** The ask of `route.performance`: the period's window, every sport. */
export function performanceAsk(id: string, period: Period, today: Date) {
  return askOf(id, period, null, today);
}

/**
 * The ask of `route.attempts`: every attempt, in no sport filter. Naming the
 * activity being viewed marks its own attempt as current.
 */
export function attemptsAsk(id: string, currentActivityId: string | null = null) {
  return { id, currentActivityId, sportTypeFilter: null };
}

/** The three asks a route's page reads its detail from, for a period as of `today`. */
export function routePageAsks(id: string, period: Period, today: Date) {
  return {
    detail: { id },
    performance: performanceAsk(id, period, today),
    attempts: attemptsAsk(id),
    history: { id },
  };
}

/**
 * Every read the route page asks for one route as it opens, in the order the page asks them.
 * The sync fills the copy with these, so a read the page adds to `routePageAsks` is kept
 * without a second list.
 */
export function routeReads(
  _queries: { speaks(version: number): boolean },
  id: string,
  today = new Date()
): { method: keyof Methods; args: object }[] {
  const asks = routePageAsks(id, SECTION_PERIOD, today);
  return [
    { method: 'route.detail', args: asks.detail },
    { method: 'route.performance', args: asks.performance },
    { method: 'route.attempts', args: asks.attempts },
    { method: 'route.history', args: asks.history },
  ];
}

export type Attempt = {
  activityId: string;
  name: string;
  /** Epoch seconds. */
  date: number;
  /** Metres per second. */
  speed: number;
  /** The engine's pace text for a sport read as a pace; null for any other. */
  paceText: { metricText: string; imperialText: string } | null;
  /** The attempt's sport, which says whether a pace is over a kilometre or 100 m. */
  sportType: string | null;
  /** Seconds. */
  movingTime: number;
  isBest: boolean;
  /** The engine's direction of the attempt: `same`, `reverse` or `partial`. */
  direction: string;
  /** The engine's place among the counted attempts of its direction; null where it has none. */
  rank: number | null;
  /** Seconds behind the engine's fastest counted attempt of its direction; null where it has none. */
  gap: number | null;
  /** Beats per minute; null where the activity recorded none. */
  avgHr: number | null;
  /** Watts; null where the activity recorded none. */
  avgPower: number | null;
  /** Metres climbed over the attempt. */
  elevationGain: number;
};

export const ATTEMPT_COLUMNS = [
  'name',
  'date',
  'time',
  'gap',
  'rank',
  'direction',
  'speed',
] as const;
export type AttemptColumn = (typeof ATTEMPT_COLUMNS)[number];
export type AttemptOrder = { column: AttemptColumn; descending: boolean };

const DIRECTION_ORDER = ['same', 'reverse', 'partial'];

/** Whether the attempts run both ways, which is when the table shows a Direction column. */
export function hasBothDirections(rows: readonly Attempt[]): boolean {
  return (
    rows.some((row) => row.direction === 'same') && rows.some((row) => row.direction === 'reverse')
  );
}

/**
 * The table's rows ordered as asked, ties by date; the input is left as it was. An attempt the
 * engine gave no rank or gap sorts after the ones that have one, whichever way the column runs.
 */
export function attemptsOf<Row extends Attempt>(rows: readonly Row[], order: AttemptOrder): Row[] {
  if (order.column === 'name') {
    const named = order.descending ? -1 : 1;
    return [...rows].sort((a, b) => named * a.name.localeCompare(b.name) || a.date - b.date);
  }
  const sign = order.descending ? -1 : 1;
  const key = (row: Attempt): number | null =>
    order.column === 'date'
      ? row.date
      : order.column === 'speed'
        ? row.speed
        : order.column === 'rank'
          ? row.rank
          : order.column === 'gap'
            ? row.gap
            : order.column === 'direction'
              ? DIRECTION_ORDER.indexOf(row.direction)
              : row.movingTime;
  return [...rows].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    if (x === null || y === null) return x === y ? a.date - b.date : x === null ? 1 : -1;
    return sign * (x - y) || a.date - b.date;
  });
}

/** Press a column head: the same column reverses, a new one opens in its natural order. */
export function pressedAttempts(order: AttemptOrder, column: AttemptColumn): AttemptOrder {
  return order.column === column
    ? { column, descending: !order.descending }
    : { column, descending: column === 'date' || column === 'speed' };
}

export type Side = 'ahead' | 'behind' | 'level';

/** Ahead of the reference when the attempt took less time than it. */
export function sideOf(movingTime: number, referenceTime: number): Side {
  return movingTime < referenceTime ? 'ahead' : movingTime > referenceTime ? 'behind' : 'level';
}

/** The time of the named reference when it is among the rows; null otherwise, with no stand-in. */
export function referenceTimeOf(
  rows: readonly Attempt[],
  referenceId: string | null
): number | null {
  return rows.find((row) => row.activityId === referenceId)?.movingTime ?? null;
}

/**
 * The engine's trend band over a route's counted attempts, with each time moved to milliseconds to
 * sit on the over-time chart's date axis. Empty where the engine answered none.
 */
export function trendBandOf(points: readonly FfiTrendBandPoint[] | null): CurveBandPoint[] {
  return (points ?? []).map((point) => ({
    time: point.time * 1000,
    value: point.value,
    lower: point.lower,
    upper: point.upper,
  }));
}

export type SpreadBin = { low: number; high: number; count: number };

/** The engine's bins as ranges of seconds; none for a direction it did not bin. */
export function spreadBins(
  histogram: Pick<NonNullable<Histogram>, 'startSecs' | 'binWidthSecs' | 'counts'> | null
): SpreadBin[] {
  if (!histogram) return [];
  return histogram.counts.map((count, at) => ({
    low: histogram.startSecs + at * histogram.binWidthSecs,
    high: histogram.startSecs + (at + 1) * histogram.binWidthSecs,
    count,
  }));
}

export type HistoryRow = {
  id: number;
  at: string;
  kind: string;
  version: number | null;
  pinned: boolean;
  /** The activities the entry's chips draw; an id with no name is named by the id. */
  activities: { id: string; name: string }[];
};

/**
 * The ledger's rows, oldest first. A row's geometry version is pinned when the
 * ledger says that version is the one the section follows.
 */
export function historyRowsOf(history: History): HistoryRow[] {
  const names = new Map(history.names.map((n) => [n.activityId, n.name]));
  return [...history.history]
    .sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id)
    .map((event) => ({
      id: event.id,
      at: event.at,
      kind: event.kind,
      version: event.geometryVersion,
      pinned: event.geometryVersion !== null && event.geometryVersion === history.pinnedVersion,
      activities: (event.details?.around ?? []).map((id) => ({ id, name: names.get(id) ?? id })),
    }));
}

/**
 * Which side of the reference the picked attempt finished, for the map's colouring. Null with no
 * attempt picked, no such attempt or no attempts.
 */
export function pickedSideOf(
  rows: readonly Attempt[],
  reference: { id: string } | null,
  picked: string | null
): Side | null {
  const row = rows.find((candidate) => candidate.activityId === picked);
  const time = referenceTimeOf(rows, reference?.id ?? null);
  return row && time !== null ? sideOf(row.movingTime, time) : null;
}

/** The experimental panels the phone has turned on. */
export type PanelSwitches = { correlations: boolean };

export type YearRow = {
  year: number;
  traversals: number;
  activities: number;
  /** Seconds, the best time of the direction on view that year; null with none. */
  bestTime: number | null;
  /** The year's best outing is the one holding the direction's record. */
  record: boolean;
};

export type SplitRow = {
  fromM: number;
  toM: number;
  /** Seconds over the split, as the engine's summary holds them. */
  median: number;
  lower: number;
  upper: number;
};

/** One correlation row as the engine sent it: its words, its order, and its figures when it has any. */
export type MoverRow = {
  variable: string;
  strength: string;
  fasterWhen: string | null;
  /** The largest pair count in this row's direction. */
  largestN: number;
  /** The engine's reading of the row: `mover`, `too_few_to_tell`, `no_clear_link` or `none`. */
  reading: string;
  /** Attempts a moderate link would still need, for a `too_few_to_tell` row. */
  attemptsNeeded: number | null;
  /** A mover that did not hold after adjusting for the family. */
  demoted: boolean;
  n: number;
  figures: { r: number; n: number; low: number; high: number } | null;
};

/** The efficiency trend as the engine sent it: its load, its change and interval, its effort counts and the dates they span. */
export type EfficiencyRow = {
  sportType: string;
  /** The pace the efforts are moved to, in seconds per kilometre, for a trend matched on pace. */
  referencePaceSecsPerKm: number | null;
  /** The power the efforts are moved to, for a trend matched on power. */
  referencePowerWatts: number | null;
  hrChangeBpm: number;
  hrChangeIntervalBpm: number;
  effortCount: number;
  /** Efforts still missing before a change is stated, 0 from eight. */
  effortsNeeded: number;
  /** The oldest and newest effort in the range on view, as wall-clock seconds. */
  firstDate: number | null;
  lastDate: number | null;
};

/**
 * What the detail pages draw below the chart, placed from the read as it came. The years keep the
 * summary's order, the splits and movers are the direction on view's, and the efficiency panel
 * is null with no trend, and the movers panel is null while its switch is off.
 */
export function panelsOf(
  performance: Performance,
  direction: 'forward' | 'reverse',
  on: PanelSwitches
): {
  years: YearRow[];
  splits: SplitRow[];
  movesWith: MoverRow[] | null;
  efficiency: EfficiencyRow | null;
} {
  const summary = performance.calendarSummary;
  const record = (direction === 'forward' ? summary?.forwardPr : summary?.reversePr) ?? null;
  const years = (summary?.years ?? []).map((entry) => {
    const best = entry[direction];
    return {
      year: entry.year,
      traversals: entry.traversalCount,
      activities: entry.activityCount,
      bestTime: best?.bestTime ?? null,
      record: best !== null && record !== null && best.bestActivityId === record.bestActivityId,
    };
  });

  const found = performance.curves?.[direction]?.splitSummary ?? null;
  const step = performance.curves?.splitStepM ?? 0;
  const splits = found
    ? Array.from(floatsOf(found.medianSecs), (median, at) => ({
        fromM: at * step,
        toM: (at + 1) * step,
        median,
        lower: floatsOf(found.lowerQuartileSecs)[at] ?? NaN,
        upper: floatsOf(found.upperQuartileSecs)[at] ?? NaN,
      }))
    : [];

  const side = direction === 'forward' ? 'same' : 'reverse';
  // The engine's rows in its order, each with its own words: nothing is filtered, banded or
  // re-sorted here.
  const movesWith = on.correlations
    ? performance.correlations
        .filter((row) => row.direction === side)
        .map((row) => {
          const { result } = row;
          const figures =
            'mover' in result
              ? result.mover
              : 'inconclusive' in result
                ? result.inconclusive
                : null;
          const n = figures
            ? figures.n
            : 'tooFew' in result
              ? result.tooFew.n
              : (result as { undefined: { n: number } }).undefined.n;
          return {
            variable: row.variable,
            strength: row.strength,
            fasterWhen: row.fasterWhen,
            largestN: row.largestN,
            reading: row.reading,
            attemptsNeeded: row.attemptsNeeded,
            demoted: row.demoted,
            n,
            figures,
          };
        })
    : null;

  const trend = performance.efficiencyTrend;
  const efficiency = trend
    ? {
        sportType: trend.sportType,
        referencePaceSecsPerKm: trend.referencePaceSecsPerKm,
        referencePowerWatts: trend.referencePowerWatts,
        hrChangeBpm: trend.hrChangeBpm,
        hrChangeIntervalBpm: trend.hrChangeIntervalBpm,
        effortCount: trend.effortCount,
        effortsNeeded: trend.effortsNeeded,
        firstDate: trend.points[0]?.date ?? null,
        lastDate: trend.points[trend.points.length - 1]?.date ?? null,
      }
    : null;
  return { years, splits, movesWith, efficiency };
}

/** The window a year row opens the page on: that calendar year, whole. */
export function yearPeriod(year: number): Period {
  return { kind: 'custom', from: `${year}-01-01`, to: `${year}-12-31` };
}

export type ExtraAttemptColumn = 'heartRate' | 'power' | 'climb';

/** The extra attempt columns at least one attempt has a figure for, in table order. */
export function extraAttemptColumns(
  rows: readonly { avgHr: number | null; avgPower: number | null; elevationGain: number }[]
): ExtraAttemptColumn[] {
  const found: ExtraAttemptColumn[] = [];
  if (rows.some((row) => row.avgHr !== null)) found.push('heartRate');
  if (rows.some((row) => row.avgPower !== null)) found.push('power');
  if (rows.some((row) => row.elevationGain > 0)) found.push('climb');
  return found;
}
