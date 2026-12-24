import type { TFunction } from 'i18next';
import { FfiThresholdField, type FfiThresholdHistory } from 'veloqrs';
import { fieldUnit } from './thresholdEntry';
import { figureLabel } from './thresholdEditor';

/** One dated change of a figure, as the list draws it. */
export interface ChangeRow {
  key: string;
  /** Epoch seconds of the day the change was first carried. */
  date: number;
  label: string;
  after: string;
  before: string | null;
  /** The activity that first carried it, or null for a reading no activity carried. */
  activityId: string | null;
}

/** A sport's changes, newest first. */
export interface ChangeGroup {
  sport: string;
  rows: ChangeRow[];
}

function figureText(t: TFunction, field: FfiThresholdField, value: number): string {
  return `${value} ${fieldUnit(t, field, true)}`;
}

/**
 * The history's changes grouped by sport, newest first inside each group, with
 * a sport that has none left out. A threshold pace reading's before is the
 * reading ahead of it, and it opens no activity.
 */
export function changeGroups(
  t: TFunction,
  history: FfiThresholdHistory,
  isMetric: boolean
): ChangeGroup[] {
  return history.sports
    .map((entry) => {
      const rows: ChangeRow[] = entry.lanes.flatMap((lane) =>
        lane.changes.map((change) => ({
          key: `${lane.field}-${change.activityId}-${change.date}`,
          date: change.date,
          label: figureLabel(t, entry.sport, lane.field),
          after: figureText(t, lane.field, change.after),
          before: change.before == null ? null : figureText(t, lane.field, change.before),
          activityId: change.activityId,
        }))
      );
      const readings = history.thresholdPaces.filter((reading) => reading.sport === entry.sport);
      const text = (reading: (typeof readings)[number]) =>
        `${isMetric ? reading.pace.metricText : reading.pace.imperialText} ${fieldUnit(
          t,
          FfiThresholdField.ThresholdPace,
          isMetric,
          entry.sport === 'Swim'
        )}`;
      let held: string | null = null;
      for (const reading of readings) {
        const after = text(reading);
        if (after !== held) {
          rows.push({
            key: `pace-${reading.date}`,
            date: reading.date,
            label: figureLabel(t, entry.sport, FfiThresholdField.ThresholdPace),
            after,
            before: held,
            activityId: null,
          });
        }
        held = after;
      }
      return { sport: entry.sport, rows: rows.sort((a, b) => b.date - a.date) };
    })
    .filter((group) => group.rows.length > 0);
}
