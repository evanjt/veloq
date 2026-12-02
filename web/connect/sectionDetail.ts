// What the section page shows of the engine's performance read, placed for the
// charts and tables: the ask for a sport and a range, the points of one
// direction, the engine's histogram bins, the stats of each direction and each
// lap's delta curve. The engine computes every figure; this only selects and
// lays out what it answered. Pure, so a test drives it without a browser.

import type { Methods } from './schema';

export type Performance = Methods['section.performance']['result'];
export type Detail = Methods['section.detail']['result'];

export type RangeId = '90d' | '1y' | 'all';

/** The ranges the page offers, each in days; `all` is longer than any library. */
export const RANGES: readonly { id: RangeId; days: number }[] = [
  { id: '90d', days: 90 },
  { id: '1y', days: 365 },
  { id: 'all', days: 36_500 },
];

export const OPENING_RANGE: RangeId = '1y';

export const isRange = (value: string | null): value is RangeId =>
  RANGES.some((range) => range.id === value);

/** The ask of `section.performance` for a range and a sport; no sport lets the engine choose. */
export function askOf(id: string, range: RangeId, sport: string | null) {
  const days = RANGES.find((candidate) => candidate.id === range)?.days ?? 365;
  return { id, timeRangeDays: days, sportFilter: sport, highlightActivityId: null };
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
