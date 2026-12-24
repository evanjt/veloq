// The effort overlay of a section's or a route's page: up to ten chosen laps' streams drawn over
// the distance along the line, with the line's elevation profile behind them. Pure, so a test
// drives it without a browser. The engine projects every lap onto the line and resamples its
// streams onto one grid; this only places what it answered and resamples nothing.

import { compareColour, MAX_COMPARED } from './compare';
import { cadenceUnitLabel } from './format';
import { floatsOf } from './link';
import type { Methods } from './schema';

type SeriesRead = Methods['section.series']['result'];
type SeriesAsk = Methods['section.series']['params'];
type MissingReason = SeriesRead['missing'][number]['reason'];

export type OverlaySeries = SeriesAsk['series'][number];

/** The streams the overlay draws, one at a time, in the order the switch lists them. */
export const OVERLAY_SERIES: readonly OverlaySeries[] = [
  'speed',
  'heartRate',
  'power',
  'cadence',
  'timeGap',
];

/** The single key that shows each series: its place in the switch. */
export const SERIES_KEYS: Readonly<Record<OverlaySeries, string>> = {
  speed: '1',
  heartRate: '2',
  power: '3',
  cadence: '4',
  timeGap: '5',
};

/** The single key that opens the overlay. */
export const OVERLAY_KEY = 'o';

/** The series the address names, speed when it names none the overlay draws. */
export const seriesOf = (named: string | null): OverlaySeries =>
  OVERLAY_SERIES.find((series) => series === named) ?? 'speed';

/** A lap chosen in the table: its activity, where on the activity it starts, and its row's name. */
export type ChosenLap = { activityId: string; startIndex: number; name: string };

/** A chosen lap with the compare class the table row, the chart line and the map pass share. */
export type OverlayLap = ChosenLap & { colour: string };

/**
 * The first ten chosen laps, each in the compare class of its activity's place among the chosen
 * laps' activities: the table and the map colour by activity, so two laps of one ride share one.
 */
export function overlayLaps(chosen: readonly ChosenLap[]): OverlayLap[] {
  const laps = chosen.slice(0, MAX_COMPARED);
  const activities: string[] = [];
  for (const lap of laps) if (!activities.includes(lap.activityId)) activities.push(lap.activityId);
  return laps.map((lap) => ({ ...lap, colour: compareColour(activities.indexOf(lap.activityId)) }));
}

/**
 * What the read is asked for the chosen laps: the first ten, with every series at once so that
 * switching series asks nothing more. Null with no lap chosen.
 */
export function seriesAsk(
  id: string,
  sportType: string | null,
  laps: readonly ChosenLap[]
): SeriesAsk | null {
  if (laps.length === 0) return null;
  return {
    id,
    sportType,
    laps: laps
      .slice(0, MAX_COMPARED)
      .map(({ activityId, startIndex }) => ({ activityId, startIndex })),
    series: [...OVERLAY_SERIES],
  };
}

export type OverlayLine = {
  /** The lap's own key, its activity and start index. */
  id: string;
  activityId: string;
  startIndex: number;
  name: string;
  colour: string;
  /** The lap was ridden the other way, and its series turned to run from the far end. */
  reverse: boolean;
  /** The unit the lap's cadence is written in, which its own sport sets. */
  cadenceUnit: 'rpm' | 'spm';
  /** The series at each grid point along the line from its start; null where it has no sample. */
  values: (number | null)[];
  /** The share of the line's length from its start where the lap is at grid point `at`. */
  shareAt: (at: number) => number;
};

/** A chosen lap that is not drawn, and why: the read's own reason, or no such stream. */
export type MissingLap = {
  activityId: string;
  startIndex: number;
  name: string;
  reason: MissingReason | 'noStream';
};

/** The line's profile on the grid, in metres from the line's start. */
export type Backdrop = { metres: number[]; elevation: number[]; grade: number[] };

export type Overlay = {
  /** Metres from the line's start of each grid point. */
  metres: number[];
  lines: OverlayLine[];
  /** Null when the read has no profile. */
  backdrop: Backdrop | null;
  /** A drawn lap was ridden the other way. */
  reverse: boolean;
  /**
   * The unit the drawn laps' cadence is written in: both, joined, when a run and a ride share the
   * read. Null with no lap drawn.
   */
  cadenceUnit: string | null;
  missing: MissingLap[];
};

const finiteOrNull = (value: number) => (Number.isFinite(value) ? value : null);

export const lapKey = (lap: { activityId: string; startIndex: number }) =>
  `${lap.activityId}@${lap.startIndex}`;

const clampShare = (share: number) => Math.min(1, Math.max(0, share));

/**
 * The chart input for one series: a line per answered lap holding that stream, in the chosen
 * order and its lap's colour, and every chosen lap left out named with its reason. The engine
 * answers a reverse lap on its own axis from the far end of the line; its points are taken in the
 * other order, so every lap and the profile run along the line from its start, the reverse lap's
 * points within one grid step of where they lie.
 */
export function overlayOf(
  read: SeriesRead,
  laps: readonly OverlayLap[],
  series: OverlaySeries
): Overlay {
  const lines: OverlayLine[] = [];
  const missing: MissingLap[] = [];
  const length = read.lengthM;
  for (const lap of laps) {
    const found = read.laps.find(
      (entry) => entry.activityId === lap.activityId && entry.startIndex === lap.startIndex
    );
    if (!found) {
      const refused = read.missing.find(
        (entry) => entry.activityId === lap.activityId && entry.startIndex === lap.startIndex
      );
      if (refused) missing.push({ ...pick(lap), reason: refused.reason });
      continue;
    }
    const stream = found[series];
    if (!stream) {
      missing.push({ ...pick(lap), reason: 'noStream' });
      continue;
    }
    const reverse = found.direction === 'reverse';
    const values = Array.from(floatsOf(stream), finiteOrNull);
    lines.push({
      id: lapKey(lap),
      activityId: lap.activityId,
      startIndex: lap.startIndex,
      name: lap.name,
      colour: lap.colour,
      reverse,
      cadenceUnit: cadenceUnitLabel(found.cadenceUnit),
      values: reverse ? values.reverse() : values,
      shareAt: (at) => (length > 0 ? clampShare((at * read.gridStepM) / length) : 0),
    });
  }
  const points = Math.max(0, ...lines.map((line) => line.values.length));
  return {
    metres: Array.from({ length: points }, (_, at) => at * read.gridStepM),
    lines,
    backdrop: backdropOf(read),
    reverse: lines.some((line) => line.reverse),
    cadenceUnit: cadenceUnitOf(lines),
    missing,
  };
}

/** The distinct cadence units of the lines in a fixed order, joined; null with no line. */
function cadenceUnitOf(lines: readonly OverlayLine[]): string | null {
  const units = (['rpm', 'spm'] as const).filter((unit) =>
    lines.some((line) => line.cadenceUnit === unit)
  );
  return units.length ? units.join(' / ') : null;
}

const pick = (lap: OverlayLap) => ({
  activityId: lap.activityId,
  startIndex: lap.startIndex,
  name: lap.name,
});

/** The line's profile on the grid, from its start. */
function backdropOf(read: SeriesRead): Backdrop | null {
  if (!read.profile) return null;
  const elevation = Array.from(floatsOf(read.profile.elevationM));
  const grade = Array.from(floatsOf(read.profile.gradePercent));
  return { metres: elevation.map((_, at) => at * read.gridStepM), elevation, grade };
}

/** The three bands the profile is shaded in: under 2 %, 2 to 6 %, and over 6 %. */
export type GradeBand = 'gentle' | 'moderate' | 'steep';

/** The bands in order, each with the grade in percent it runs up to. */
export const GRADE_BANDS: readonly { band: GradeBand; upTo: number }[] = [
  { band: 'gentle', upTo: 2 },
  { band: 'moderate', upTo: 6 },
  { band: 'steep', upTo: Infinity },
];

const bandOf = (percent: number): GradeBand =>
  GRADE_BANDS.find((entry) => percent <= entry.upTo)?.band ?? 'gentle';

/** A stretch of the profile from point `from` to point `to` drawn in one band. */
export type GradeRun = { from: number; to: number; band: GradeBand };

/**
 * The profile's stretches folded into runs of one band each: the stretch from a point to the next
 * takes the band of the grade where it starts, and a descent is gentle. Empty with fewer than two
 * points.
 */
export function gradeRuns(grade: readonly number[]): GradeRun[] {
  const runs: GradeRun[] = [];
  for (let at = 0; at + 1 < grade.length; at += 1) {
    const percent = grade[at] ?? 0;
    const band = bandOf(Number.isFinite(percent) ? percent : 0);
    const last = runs[runs.length - 1];
    if (last && last.band === band && last.to === at) last.to = at + 1;
    else runs.push({ from: at, to: at + 1, band });
  }
  return runs;
}
