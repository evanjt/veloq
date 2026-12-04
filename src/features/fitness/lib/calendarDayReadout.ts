import type { WellnessData } from '@/types';

/** The wellness values the readout lists, in the order it lists them. */
export type LoggedMetric = 'hrv' | 'restingHR' | 'sleepSecs' | 'sleepScore' | 'weight';

const LOGGED_ORDER: readonly LoggedMetric[] = [
  'hrv',
  'restingHR',
  'sleepSecs',
  'sleepScore',
  'weight',
];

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
    const value = day[metric];
    if (value != null) logged.push({ metric, value });
  }
  return {
    fitness: day.fitnessText ?? null,
    fatigue: day.fatigueText ?? null,
    form: day.formText ?? null,
    logged,
  };
}
