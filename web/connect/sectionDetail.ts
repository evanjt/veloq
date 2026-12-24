// What the section page shows of the engine's performance read, placed for the
// charts and tables: the ask for a sport and a range, the points of one
// direction, the engine's histogram bins, the stats of each direction and each
// lap's delta curve. The engine computes every figure; this only selects and
// lays out what it answered. Pure, so a test drives it without a browser.

import { preset, rangeDays, windowOf, type Period } from './period';
import type { Methods } from './schema';

export type Performance = Methods['section.performance']['result'];
export type Detail = Methods['section.detail']['result'];

/** The period a section or route opens on when its address names none. */
export const SECTION_PERIOD: Period = preset('last12Months');

/**
 * The ask of `section.performance` for a period and a sport; no sport lets the engine choose. The
 * engine cuts the start back from today, so the days come from `rangeDays`; a period that ends
 * before today is bounded at its last second by `windowOf`, or its figures run on to the present.
 */
export function askOf(id: string, period: Period, sport: string | null, today: Date) {
  return {
    id,
    timeRangeDays: rangeDays(period, today),
    sportFilter: sport,
    highlightActivityId: null,
    timeRangeEnd: windowOf(period, today).endTs,
  };
}

/** The asks of the section page's three reads for a period and a sport. */
export function sectionPageAsks(id: string, period: Period, sport: string | null, today: Date) {
  return {
    detail: { id },
    performance: askOf(id, period, sport, today),
    history: { id },
  };
}

/**
 * Every read the section page asks for one section as it opens, in the order the page asks
 * them. The sync fills the copy with these, so a read the page adds here is kept without a
 * second list.
 */
export function sectionReads(
  _queries: { speaks(version: number): boolean },
  id: string,
  today = new Date()
): { method: keyof Methods; args: object }[] {
  const asks = sectionPageAsks(id, SECTION_PERIOD, null, today);
  return [
    { method: 'section.detail', args: asks.detail },
    { method: 'section.performance', args: asks.performance },
    { method: 'section.history', args: asks.history },
  ];
}

export type Direction = 'forward' | 'reverse';

const forward = (direction: string) => direction !== 'reverse';

/** The directions the section was ridden in: forward always, reverse once a reverse run exists. */
export function directionsOf(performance: Performance): Direction[] {
  return performance.chartData.hasReverseRuns ? ['forward', 'reverse'] : ['forward'];
}

export type ScatterPoint = {
  lapId: string;
  activityId: string;
  name: string;
  /** Unix seconds. */
  date: number;
  /** Metres per second. */
  speed: number;
  seconds: number;
  best: boolean;
  gapSeconds: number | null;
};

/** The counted laps of one direction, oldest first. */
export function pointsOf(performance: Performance, direction: Direction): ScatterPoint[] {
  return performance.chartData.points
    .filter((point) => forward(point.direction) === (direction === 'forward'))
    .map((point) => ({
      lapId: point.lapId,
      activityId: point.activityId,
      name: point.activityName,
      date: point.activityDate,
      speed: point.speed,
      seconds: point.sectionTime,
      best: point.isBest,
      gapSeconds: point.recordGapSecs,
    }))
    .sort((a, b) => a.date - b.date);
}

export type Bin = { low: number; high: number; count: number };

/** The engine's time trend band over a direction's counted attempts; none when it answered none. */
export function trendTimeOf(performance: Performance, direction: Direction) {
  return performance.trendCurves[direction === 'forward' ? 'forwardTime' : 'reverseTime'];
}

/** The record steps of one direction, as the engine's progression lists them. */
export function recordStepsOf(performance: Performance, direction: Direction) {
  return performance.recordProgression[direction];
}

/** The engine's histogram of section times for one direction, as bins; none when it has none. */
export function binsOf(performance: Performance, direction: Direction): Bin[] {
  const histogram = performance.histograms[direction];
  if (!histogram) return [];
  return histogram.counts.map((count, at) => ({
    low: histogram.startSecs + at * histogram.binWidthSecs,
    high: histogram.startSecs + (at + 1) * histogram.binWidthSecs,
    count,
  }));
}

export type DirectionStats = {
  direction: Direction;
  count: number;
  avgTime: number | null;
  avgSpeed: number | null;
  /** Unix seconds of the latest lap. */
  last: number | null;
  /** The best lap time in the range. */
  best: number | null;
  /** The best is the record over the whole included history. */
  record: boolean;
  outsideBand: number;
};

/** The stats of each direction that has laps in the range. */
export function statsOf(performance: Performance): DirectionStats[] {
  const { performances } = performance;
  const rows: [Direction, typeof performances.forwardStats, number | null, boolean][] = [
    [
      'forward',
      performances.forwardStats,
      performances.bestForwardRecord?.bestForwardTime ?? null,
      performance.bestForwardIsRecord,
    ],
    [
      'reverse',
      performances.reverseStats,
      performances.bestReverseRecord?.bestReverseTime ?? null,
      performance.bestReverseIsRecord,
    ],
  ];
  return rows.flatMap(([direction, stats, best, record]) =>
    stats
      ? [
          {
            direction,
            count: stats.count,
            avgTime: stats.avgTime,
            avgSpeed: stats.avgSpeed,
            last: stats.lastActivity,
            best,
            record,
            outsideBand: stats.outsideBandCount,
          },
        ]
      : []
  );
}

/**
 * One direction's laps against the reference, as the shared ahead-or-behind builder reads them,
 * with the grid step that places them. None for a direction with no curves, and while the engine
 * has none.
 */
export function deltasOf(performance: Performance, direction: Direction) {
  const set = performance.curves?.[direction];
  if (!set || set.laps.length === 0) return null;
  return { direction: set, gridStepM: performance.curves?.gridStepM ?? 0 };
}

export type Candidate = Detail['mergeCandidates'][number];

/** Merge candidates by how much of their ground the section shares, most first. */
export const candidatesByOverlap = (candidates: readonly Candidate[]): Candidate[] =>
  [...candidates].sort((a, b) => b.overlapPct - a.overlapPct);
