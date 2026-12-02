// The two charts a route page and a section page share: the over-time chart, which plots each
// attempt's time with the record steps, and the ahead-or-behind chart, which draws the selected
// attempts against a named reference. Pure, so a test drives it without a browser. The engine
// computes every figure; this only selects and places what it answered.

import { compareColour, MAX_COMPARED } from "./compare";
import { floatsOf } from "./link";
import {
  directionsOf,
  type Direction,
  type Performance,
} from "./sectionDetail";

export type DeltaLine = {
  /** The attempt's activity. */
  id: string;
  /** The compare class of the attempt's place in the selection, which the table and map share. */
  colour: string;
  /** Seconds behind (positive) or ahead of (negative) the reference; null where the attempt does not reach. */
  values: (number | null)[];
};

export type DeltaLines = {
  /** Metres along the line of each grid point. */
  metres: number[];
  lines: DeltaLine[];
  /** The typical attempt's delta; null where the engine has none. */
  typical: (number | null)[] | null;
  /** The activity every line is measured against. */
  referenceId: string | null;
};

type DeltaDirection = {
  referenceActivityId: string;
  laps: readonly { activityId: string; deltaSecs: string }[];
  typicalDeltaSecs: string | null;
};

const finiteOrNull = (value: number) => (Number.isFinite(value) ? value : null);
const valuesOf = (text: string) => Array.from(floatsOf(text), finiteOrNull);

/**
 * The lines of one direction: one per selected attempt, in selection order, at most ten, each in
 * the compare class of its place. An id with no lap is left out and does not move the others'
 * colours. With nothing selected the latest attempt is drawn, and the typical one is always
 * carried. Empty with no direction.
 */
export function deltaLinesOf(
  direction: DeltaDirection | null,
  selectedIds: readonly string[],
  gridStepM: number,
): DeltaLines {
  if (!direction)
    return { metres: [], lines: [], typical: null, referenceId: null };
  const latest = direction.laps[direction.laps.length - 1];
  const wanted =
    selectedIds.length > 0
      ? selectedIds.slice(0, MAX_COMPARED)
      : [latest?.activityId];
  const lines = wanted.flatMap((id, place) => {
    const lap = direction.laps.find((candidate) => candidate.activityId === id);
    return lap && id !== undefined
      ? [{ id, colour: compareColour(place), values: valuesOf(lap.deltaSecs) }]
      : [];
  });
  const typical = direction.typicalDeltaSecs
    ? valuesOf(direction.typicalDeltaSecs)
    : null;
  const points = Math.max(
    typical?.length ?? 0,
    ...lines.map((line) => line.values.length),
  );
  return {
    metres: Array.from({ length: points }, (_, at) => at * gridStepM),
    lines,
    typical,
    referenceId: direction.referenceActivityId,
  };
}

export type OverTimePoint = {
  activityId: string;
  activityName: string;
  /** Unix seconds. */
  activityDate: number;
  /** Seconds. */
  sectionTime: number;
};

/**
 * The over-time chart's points, in seconds with the faster attempt higher, and the record steps as
 * `[milliseconds, seconds]` on the same axes. A point with no finite time or date is skipped.
 */
export function overTimeOf<P extends OverTimePoint>(
  points: readonly P[],
  steps: readonly { activityDate: number; sectionTime: number }[],
): { points: P[]; steps: [date: number, seconds: number][] } {
  return {
    points: points.filter(
      (point) =>
        Number.isFinite(point.sectionTime) &&
        Number.isFinite(point.activityDate),
    ),
    steps: steps
      .filter(
        (step) =>
          Number.isFinite(step.sectionTime) &&
          Number.isFinite(step.activityDate),
      )
      .map((step) => [step.activityDate * 1000, step.sectionTime]),
  };
}

type ChartPoint = Performance["chartData"]["points"][number];

/** The direction a view shows: the one asked for when the read has it, else forward; and those it has. */
export function directionOf(
  performance: Performance,
  asked: string | null,
): [Direction, Direction[]] {
  const directions = directionsOf(performance);
  return [
    directions.find((candidate) => candidate === asked) ?? "forward",
    directions,
  ];
}

/** The points ridden in one direction; a point with any direction but reverse is forward. */
export function pointsInDirection(
  performance: Performance,
  direction: Direction,
): ChartPoint[] {
  return performance.chartData.points.filter(
    (point) => (point.direction !== "reverse") === (direction === "forward"),
  );
}

/** The activity the engine measures one direction's attempts against, when it has named one. */
export function referenceIn(
  performance: Performance | null,
  direction: Direction,
): { id: string; source: string } | null {
  const set = performance?.curves?.[direction];
  return set
    ? { id: set.referenceActivityId, source: set.referenceSource }
    : null;
}
