import type { WellnessData } from '@/types';

/** The wellness values the readout lists, in the order it lists them. */
type LoggedMetric =
  | 'hrv'
  | 'restingHR'
  | 'sleepSecs'
  | 'sleepScore'
  | 'weight'
  | 'steps'
  | 'vo2max'
  | 'bodyFat'
  | 'bodyBattery'
  | 'garminStress'
  | 'respiration'
  | 'pulseOx';

const LOGGED_ORDER: readonly LoggedMetric[] = [
  'hrv',
  'restingHR',
  'sleepSecs',
  'sleepScore',
  'weight',
  'steps',
  'vo2max',
  'bodyFat',
  'bodyBattery',
  'garminStress',
  'respiration',
  'pulseOx',
];

/** One logged value of a day. Garmin's figures sit under `garmin`, apart from the how-you-felt stress. */
function loggedValue(day: WellnessData, metric: LoggedMetric): number | undefined {
  switch (metric) {
    case 'bodyBattery':
      return day.garmin?.bodyBattery;
    case 'garminStress':
      return day.garmin?.stress;
    case 'respiration':
      return day.garmin?.respiration;
    case 'pulseOx':
      return day.garmin?.pulseOx;
    default:
      return day[metric];
  }
}

/** What a day selected on the calendar grid states. */
interface CalendarDayReadout {
  /** The day's fitness and fatigue as the engine prints them, null where it states none. */
  fitness: string | null;
  fatigue: string | null;
  /** The day's form as the engine prints it, null where it states none. */
  form: string | null;
  /** Each value logged that day, in a fixed order. */
  logged: { metric: LoggedMetric; value: number }[];
}

/** The readout for one stored day, or null for a day with no stored row. */
export function calendarDayReadout(day: WellnessData | undefined): CalendarDayReadout | null {
  if (!day) return null;
  const logged: CalendarDayReadout['logged'] = [];
  for (const metric of LOGGED_ORDER) {
    const value = loggedValue(day, metric);
    if (value != null) logged.push({ metric, value });
  }
  return {
    fitness: day.fitnessText ?? null,
    fatigue: day.fatigueText ?? null,
    form: day.formText ?? null,
    logged,
  };
}

/** A metric the panel under the calendar grid can draw a cell for, in the order it draws them. */
export type PanelMetric = 'fitness' | 'fatigue' | 'form' | LoggedMetric;

const PANEL_ORDER: readonly PanelMetric[] = ['fitness', 'fatigue', 'form', ...LOGGED_ORDER];

/**
 * The metrics the panel draws a cell for: those some day of the window reads, in the
 * panel's order. Settled from the whole window so no selected day changes the set.
 */
export function calendarPanelMetrics(window: Iterable<WellnessData>): PanelMetric[] {
  const seen = new Set<PanelMetric>();
  for (const day of window) {
    if (day.fitnessText != null) seen.add('fitness');
    if (day.fatigueText != null) seen.add('fatigue');
    if (day.formText != null) seen.add('form');
    for (const metric of LOGGED_ORDER) if (loggedValue(day, metric) != null) seen.add(metric);
  }
  return PANEL_ORDER.filter((metric) => seen.has(metric));
}

/** One cell of the panel: the engine's printed text for a load figure, a number for a logged value. */
interface DayCell {
  metric: PanelMetric;
  value: string | number | null;
}

/** The day's value for each metric of the panel, null where the day has none. */
export function calendarDayCells(
  metrics: readonly PanelMetric[],
  readout: CalendarDayReadout | null
): DayCell[] {
  return metrics.map((metric) => {
    if (!readout) return { metric, value: null };
    if (metric === 'fitness' || metric === 'fatigue' || metric === 'form') {
      return { metric, value: readout[metric] };
    }
    return { metric, value: readout.logged.find((l) => l.metric === metric)?.value ?? null };
  });
}

/** The latest date the window holds a stored row for, null for an empty window. */
export function latestStoredDay(days: ReadonlyMap<string, WellnessData>): string | null {
  let latest: string | null = null;
  for (const date of days.keys()) if (latest === null || date > latest) latest = date;
  return latest;
}
