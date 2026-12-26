import type { TFunction } from 'i18next';
import { FfiWeekPlanPriority } from 'veloqrs';

import { formatShortDate, getMonday } from '@/shared/format/format';
import { addLocalDays, formatLocalDate, parseDay } from '@/shared/time/localDay';

/** The Monday and the Sunday of the week `day` falls in, as `YYYY-MM-DD`. */
export function weekOf(day: string): { monday: string; sunday: string } {
  const parts = parseDay(day);
  const date = parts ? new Date(parts.year, parts.month - 1, parts.day) : new Date();
  const monday = getMonday(date);
  return { monday: formatLocalDate(monday), sunday: formatLocalDate(addLocalDays(monday, 6)) };
}

/** A sport as the athlete reads it: its translated name, or the code itself when none exists. */
export function sportName(sport: string, t: TFunction): string {
  return t(`activityTypes.${sport}`, sport);
}

/** What a line is called: its text, then its saved workout's name, then its sport's name. */
export function lineName(
  line: { text: string; savedWorkoutName?: string | null; sport: string },
  t: TFunction
): string {
  if (line.text !== '') return line.text;
  return line.savedWorkoutName || sportName(line.sport, t);
}

/** A race in words, such as "Race B", or "Race" when it has no letter. */
export function raceLabel(priority: FfiWeekPlanPriority | null | undefined, t: TFunction): string {
  const letter = priority == null ? undefined : FfiWeekPlanPriority[priority];
  return letter ? t('weekPlan.raceOf', { letter }) : t('weekPlan.raceNoLetter');
}

/** The Monday `weeks` weeks on from `monday`, back when negative. */
export function shiftWeek(monday: string, weeks: number): string {
  const parts = parseDay(monday);
  if (!parts) return monday;
  return formatLocalDate(addLocalDays(new Date(parts.year, parts.month - 1, parts.day), weeks * 7));
}

/** The week's dates as a range, such as "21 to 27 Dec", the month named once when it is one. */
export function weekRange(monday: string, t: TFunction): string {
  const { sunday } = weekOf(monday);
  const sameMonth = monday.slice(0, 7) === sunday.slice(0, 7);
  return t('weekPlan.range', {
    from: sameMonth ? String(Number(monday.slice(8))) : formatShortDate(monday),
    to: formatShortDate(sunday),
  });
}

/** The day an Add starts on: today in this week, and the Monday in any other. */
export function addStartDay(monday: string, today: string): string {
  return weekOf(today).monday === monday ? today : monday;
}
