// What the thresholds pane draws over time: one sport's change rows and the
// points of its chart, read from `settings.thresholdHistory`. Pure, so a test
// drives it without a browser. Nothing here is computed from a figure: each
// value is what the phone answered.

import type { Methods } from './schema';
import { paceUnit } from './dashboard';
import { dayOfWall } from './fitness';
import type { ThresholdField } from './thresholdSettings';

export type ThresholdHistory = Methods['settings.thresholdHistory']['result'];

/** The figures with a history lane, in the phone's order. */
export type LaneField = Extract<ThresholdField, 'ftp' | 'thresholdHr' | 'maxHr'>;

/** What a change row is of: a lane figure, the threshold pace, or the cycling eFTP. */
export type ChangeField = LaneField | 'thresholdPace' | 'eftp';

export type ChangeRow = {
  field: ChangeField;
  /** The activity that carried the change; a stored pace reading has none. */
  activityId: string | null;
  /** Epoch seconds of the first activity scored against the new value. */
  date: number;
  /** The figure as written in the table, in the page's units. */
  before: string | null;
  after: string;
};

type Units = 'metric' | 'imperial';

/** The one owner of which sports have an eFTP: only cycling does. */
const hasEftp = (sport: string): boolean => sport === 'Ride';

/** The sports the history answered, in its order. */
export function historySports(history: ThresholdHistory | undefined): string[] {
  return (history?.sports ?? []).map((entry) => entry.sport);
}

/** The pace readings stored for a sport, oldest first. */
function paceReadings(history: ThresholdHistory | undefined, sport: string) {
  return (history?.thresholdPaces ?? [])
    .filter((reading) => reading.sport === sport)
    .sort((a, b) => a.date - b.date);
}

/**
 * One sport's changes across its figures, its threshold pace readings and, for cycling, its eFTP
 * changes, newest first. A pace reading's before is the reading ahead of it.
 */
export function changeRows(
  history: ThresholdHistory | undefined,
  sport: string,
  units: Units = 'metric'
): ChangeRow[] {
  const entry = history?.sports?.find((candidate) => candidate.sport === sport);
  const rows: ChangeRow[] = (entry?.lanes ?? []).flatMap((lane) =>
    lane.changes.map((change) => ({
      field: lane.field as LaneField,
      activityId: change.activityId,
      date: change.date,
      before: change.before === null ? null : String(change.before),
      after: String(change.after),
    }))
  );
  const text = (reading: { pace: { metricText: string; imperialText: string } }) =>
    units === 'metric' ? reading.pace.metricText : reading.pace.imperialText;
  let held: string | null = null;
  for (const reading of paceReadings(history, sport)) {
    rows.push({
      field: 'thresholdPace',
      activityId: null,
      date: reading.date,
      before: held,
      after: text(reading),
    });
    held = text(reading);
  }
  if (hasEftp(sport)) {
    for (const change of history?.eftp?.changes ?? []) {
      rows.push({
        field: 'eftp',
        activityId: change.activityId,
        date: change.date,
        before: String(change.eftp - change.delta),
        after: String(change.eftp),
      });
    }
  }
  return rows.sort((a, b) => b.date - a.date);
}

/** The sport's threshold pace readings as milliseconds and minutes per the page's unit; empty for a sport with no pace. */
export function paceSteps(
  history: ThresholdHistory | undefined,
  sport: string,
  units: Units
): { unit: string; points: [x: number, minutes: number][] } | null {
  const pace = paceUnit(sport, units === 'metric');
  if (!pace) return null;
  const points = paceReadings(history, sport).map((reading): [number, number] => [
    reading.date * 1000,
    pace.metres / reading.pace.speed / 60,
  ]);
  return points.length > 0 ? { unit: pace.unit, points } : null;
}

/** The sport's eFTP changes as milliseconds and watts; only cycling has them. */
export function eftpMarks(
  history: ThresholdHistory | undefined,
  sport: string
): [x: number, watts: number][] {
  if (!hasEftp(sport)) return [];
  return (history?.eftp?.changes ?? []).map((change) => [change.date * 1000, change.eftp]);
}

/** The first and last day, `YYYY-MM-DD`, the history draws anything on, or null when it draws nothing. */
export function historyWindow(
  history: ThresholdHistory | undefined
): { oldest: string; newest: string } | null {
  const seconds = [
    ...(history?.sports ?? []).flatMap((entry) =>
      entry.lanes.flatMap((lane) => lane.changes.map((change) => change.date))
    ),
    ...(history?.thresholdPaces ?? []).map((reading) => reading.date),
    ...(history?.eftp?.changes ?? []).map((change) => change.date),
    ...(history?.eftp?.history ?? []).map((point) => point.date),
  ];
  if (seconds.length === 0) return null;
  return { oldest: dayOfWall(Math.min(...seconds)), newest: dayOfWall(Math.max(...seconds)) };
}

/**
 * One figure's steps for the chart: the value in force at the window's start,
 * when the phone answered one, then each change at its date. X is milliseconds.
 */
export function figureSteps(
  history: ThresholdHistory | undefined,
  sport: string,
  field: LaneField,
  windowStart: number | null
): [x: number, value: number][] {
  const lane = history?.sports
    ?.find((candidate) => candidate.sport === sport)
    ?.lanes.find((candidate) => candidate.field === field);
  if (!lane) return [];
  const steps: [number, number][] = lane.changes.map((change) => [
    change.date * 1000,
    change.after,
  ]);
  if (lane.inForce !== null && windowStart !== null) steps.unshift([windowStart, lane.inForce]);
  return steps;
}

/** The eFTP the phone estimated each day, as milliseconds and watts; only cycling has one. */
export function eftpPoints(
  history: ThresholdHistory | undefined,
  sport: string
): [number, number][] {
  if (!hasEftp(sport)) return [];
  return (history?.eftp?.history ?? []).map((point) => [point.date * 1000, point.value]);
}
