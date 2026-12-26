import type { FfiPlanPair, FfiWeekPlanChange, FfiWeekPlanLine } from 'veloqrs';

import type { TFunction } from 'i18next';

import { getMonday } from '@/shared/format/format';
import { addLocalDays, formatLocalDate, parseDay } from '@/shared/time/localDay';

/** The Monday and the Sunday of the week `day` falls in, as `YYYY-MM-DD`. */
export function weekOf(day: string): { monday: string; sunday: string } {
  const parts = parseDay(day);
  const date = parts ? new Date(parts.year, parts.month - 1, parts.day) : new Date();
  const monday = getMonday(date);
  return { monday: formatLocalDate(monday), sunday: formatLocalDate(addLocalDays(monday, 6)) };
}

/**
 * What an Undo of `change` writes: the lines it touched as they were and none it added, then the
 * pairs it touched as they were, and the athlete's word taken back on an activity that had none.
 */
export function undoOf(change: FfiWeekPlanChange): {
  remove: string[];
  restore: FfiWeekPlanLine[];
  pairs: FfiPlanPair[];
  clear: string[];
} {
  const had = new Set(change.before.map((l) => l.id));
  const paired = new Set(change.pairsBefore.map((p) => p.activityId));
  return {
    remove: change.after.filter((l) => !had.has(l.id)).map((l) => l.id),
    restore: change.before,
    pairs: change.pairsBefore,
    clear: change.pairsAfter.filter((p) => !paired.has(p.activityId)).map((p) => p.activityId),
  };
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
