// What the routes and sections pages draw of a selected row beyond its facts:
// the performance chart's points, the attempts table's order and the history
// ledger's rows. Pure, so a test drives it without a browser. The engine
// computes every figure; this only places and orders what it answered.

import type { CurveBandPoint } from './charts/Chart';
import { floatsOf } from './link';
import { rangeDays, type Period } from './period';
import type { FfiTrendBandPoint, Methods } from './schema';
import { SECTION_PERIOD } from './sectionDetail';

export type Performance = Methods['section.performance']['result'];
export type ChartPoint = Performance['chartData']['points'][number];
export type History = Methods['section.history']['result'];
export type RouteAttempts = Methods['route.attempts']['result'];
export type Histogram = Methods['route.attempts']['result']['histograms']['forward'];
export type Curves = NonNullable<Performance['curves']>;

/** Days of history the performance chart opens over. */
export const RANGE_DAYS = 365;

/** The ask of `route.performance` and `section.performance`. */
export function performanceAsk(id: string, timeRangeDays: number) {
  return { id, timeRangeDays, sportFilter: null, timeRangeEnd: null, highlightActivityId: null };
}

/**
 * The ask of `route.attempts`: every attempt, in no sport filter. Naming the
 * activity being viewed marks its own attempt as current.
 */
export function attemptsAsk(id: string, currentActivityId: string | null = null) {
  return { id, currentActivityId, sportTypeFilter: null };
}

/** The three asks a route's page reads its detail from, for a range of `timeRangeDays`. */
export function routePageAsks(id: string, timeRangeDays: number) {
  return {
    detail: { id },
    performance: performanceAsk(id, timeRangeDays),
    attempts: attemptsAsk(id),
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
  const asks = routePageAsks(id, rangeDays(SECTION_PERIOD, today));
  return [
    { method: 'route.detail', args: asks.detail },
    { method: 'route.performance', args: asks.performance },
    { method: 'route.attempts', args: asks.attempts },
  ];
}

export type PlotPoint = { id: string; name: string; x: number; y: number; best: boolean };

/**
 * The performance chart's points in a `width` by `height` plot: date across,
 * speed up. A point with no finite speed is skipped. With one date or one speed
 * the points sit mid-plot rather than on an edge.
 */
export function chartPointsOf(
  points: readonly Pick<
    ChartPoint,
    'activityId' | 'activityName' | 'activityDate' | 'speed' | 'isBest'
  >[],
  width: number,
  height: number
): PlotPoint[] {
  const drawn = points.filter((p) => Number.isFinite(p.speed) && Number.isFinite(p.activityDate));
  if (drawn.length === 0) return [];
  const dates = drawn.map((p) => p.activityDate);
  const speeds = drawn.map((p) => p.speed);
  const [d0, d1] = [Math.min(...dates), Math.max(...dates)];
  const [s0, s1] = [Math.min(...speeds), Math.max(...speeds)];
  const place = (value: number, low: number, high: number, extent: number) =>
    high === low ? extent / 2 : ((value - low) / (high - low)) * extent;
  return drawn.map((p) => ({
    id: p.activityId,
    name: p.activityName,
    x: place(p.activityDate, d0, d1, width),
    y: height - place(p.speed, s0, s1, height),
    best: p.isBest,
  }));
}

export type Attempt = {
  activityId: string;
  name: string;
  /** Epoch seconds. */
  date: number;
  /** Metres per second. */
  speed: number;
  /** Seconds. */
  movingTime: number;
  isBest: boolean;
  /** Beats per minute; null where the activity recorded none. */
  avgHr: number | null;
  /** Watts; null where the activity recorded none. */
  avgPower: number | null;
  /** Metres climbed over the attempt. */
  elevationGain: number;
};

export const ATTEMPT_COLUMNS = ['name', 'date', 'time', 'gap', 'rank', 'speed'] as const;
export type AttemptColumn = (typeof ATTEMPT_COLUMNS)[number];
export type AttemptOrder = { column: AttemptColumn; descending: boolean };

/** The table's rows ordered as asked, ties by date; the input is left as it was. */
export function attemptsOf(rows: readonly Attempt[], order: AttemptOrder): Attempt[] {
  // The gap and the rank both follow the moving time, so they order as it does.
  if (order.column === 'name') {
    const named = order.descending ? -1 : 1;
    return [...rows].sort((a, b) => named * a.name.localeCompare(b.name) || a.date - b.date);
  }
  const key = (row: Attempt) =>
    order.column === 'date' ? row.date : order.column === 'speed' ? row.speed : row.movingTime;
  const sign = order.descending ? -1 : 1;
  return [...rows].sort((a, b) => sign * (key(a) - key(b)) || a.date - b.date);
}

/** Press a column head: the same column reverses, a new one opens in its natural order. */
export function pressedAttempts(order: AttemptOrder, column: AttemptColumn): AttemptOrder {
  return order.column === column
    ? { column, descending: !order.descending }
    : { column, descending: column === 'date' || column === 'speed' };
}

export type RankedAttempt = Attempt & {
  /** Seconds slower than the fastest attempt; 0 for it. */
  gap: number;
  /** One more than the attempts that took less time, so equal times share a place. */
  rank: number;
};

/** The rows each with its gap to the fastest and its place; the order is the one given. */
export function rankedAttempts(rows: readonly Attempt[]): RankedAttempt[] {
  const fastest = rows.reduce((best, row) => Math.min(best, row.movingTime), Infinity);
  return rows.map((row) => ({
    ...row,
    gap: row.movingTime - fastest,
    rank: 1 + rows.filter((other) => other.movingTime < row.movingTime).length,
  }));
}

export type Side = 'ahead' | 'behind' | 'level';

/** Ahead of the reference when the attempt took less time than it. */
export function sideOf(movingTime: number, referenceTime: number): Side {
  return movingTime < referenceTime ? 'ahead' : movingTime > referenceTime ? 'behind' : 'level';
}

/**
 * The time attempts are measured against: the named reference's when it is among the rows, else
 * the fastest's. Null with no rows.
 */
export function referenceTimeOf(
  rows: readonly Attempt[],
  referenceId: string | null
): number | null {
  const named = rows.find((row) => row.activityId === referenceId);
  if (named) return named.movingTime;
  return rows.length === 0 ? null : Math.min(...rows.map((row) => row.movingTime));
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
  /** Names of the activities the entry's chips draw; an id with no name is kept as it is. */
  activities: string[];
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
      activities: (event.details?.around ?? []).map((id) => names.get(id) ?? id),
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
export type PanelSwitches = { efficiency: boolean; correlations: boolean };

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

export type MoverRow = {
  variable: string;
  r: number;
  n: number;
  low: number;
  high: number;
};

export type EfficiencyRow = {
  sportType: string;
  direction: NonNullable<Performance['efficiencyTrend']>['direction'];
  hrChangeBpm: number;
  effortCount: number;
};

/**
 * What the detail pages draw below the chart, placed from the read as it came. The years keep the
 * summary's order, the splits and movers are the direction on view's, and each experimental panel
 * is null while its switch is off.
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
  const movesWith = on.correlations
    ? performance.correlations
        .filter((row) => row.direction === side && 'mover' in row.result)
        .map((row) => ({
          variable: row.variable,
          ...('mover' in row.result ? row.result.mover : { r: 0, n: 0, low: 0, high: 0 }),
        }))
        .sort((a, b) => Math.abs(b.r) - Math.abs(a.r))
    : null;

  const trend = on.efficiency ? performance.efficiencyTrend : null;
  const efficiency = trend
    ? {
        sportType: trend.sportType,
        direction: trend.direction,
        hrChangeBpm: trend.hrChangeBpm,
        effortCount: trend.effortCount,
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
