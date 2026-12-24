import {
  FfiPlanOwner,
  type FfiPlannedEvent,
  type FfiWeekPlanChange,
  type FfiWeekPlanLine,
} from 'veloqrs';

import type { TFunction } from 'i18next';

import type { DayActivity } from '@/features/activity/light';
import { getMonday } from '@/shared/format/format';
import { addLocalDays, formatLocalDate, parseDay } from '@/shared/time/localDay';

/** One entry of a day: the source's event, or the athlete's line with what was recorded from it. */
export type WeekPlanEntry =
  | { kind: 'source'; key: string; event: FfiPlannedEvent }
  | { kind: 'own'; key: string; line: FfiWeekPlanLine; recorded: DayActivity | undefined };

interface WeekPlanDay {
  day: string;
  entries: WeekPlanEntry[];
  /** The day's activities that no line of the day was recorded from. */
  activities: DayActivity[];
}

interface WeekPlanView {
  /** The athlete's lines on no day of the week, in the order they were added. */
  undated: { line: FfiWeekPlanLine; recorded: DayActivity | undefined }[];
  /** Each day of the week that holds something, in order. */
  days: WeekPlanDay[];
}

/** The Monday and the Sunday of the week `day` falls in, as `YYYY-MM-DD`. */
export function weekOf(day: string): { monday: string; sunday: string } {
  const parts = parseDay(day);
  const date = parts ? new Date(parts.year, parts.month - 1, parts.day) : new Date();
  const monday = getMonday(date);
  return { monday: formatLocalDate(monday), sunday: formatLocalDate(addLocalDays(monday, 6)) };
}

/**
 * The week as the card draws it. A day lists the source's events first, then the athlete's lines,
 * each as its owner states it, and nothing is merged or hidden when two look alike. An activity
 * recorded from a line sits under that line, and the day's other activities follow. A day with
 * nothing in it is left out.
 */
export function weekPlanView(
  lines: readonly FfiWeekPlanLine[],
  events: readonly FfiPlannedEvent[],
  activities: readonly DayActivity[],
  monday: string,
  sunday: string
): WeekPlanView {
  const byId = new Map(activities.map((a) => [a.id, a]));
  const recordedIds = new Set(
    lines.flatMap((l) => (l.recordedActivityId != null ? [l.recordedActivityId] : []))
  );
  const days = new Map<string, WeekPlanDay>();
  const dayOf = (day: string): WeekPlanDay => {
    let entry = days.get(day);
    if (!entry) {
      entry = { day, entries: [], activities: [] };
      days.set(day, entry);
    }
    return entry;
  };

  for (const event of events) {
    if (event.owner !== FfiPlanOwner.Source || event.day < monday || event.day > sunday) continue;
    dayOf(event.day).entries.push({ kind: 'source', key: event.key, event });
  }
  const undated: WeekPlanView['undated'] = [];
  for (const line of lines) {
    const recorded =
      line.recordedActivityId != null ? byId.get(line.recordedActivityId) : undefined;
    if (line.day == null) {
      undated.push({ line, recorded });
      continue;
    }
    dayOf(line.day).entries.push({ kind: 'own', key: line.id, line, recorded });
  }
  for (const activity of activities) {
    const day = activity.startDateLocal.slice(0, 10);
    if (day < monday || day > sunday || recordedIds.has(activity.id)) continue;
    dayOf(day).activities.push(activity);
  }
  return { undated, days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)) };
}

/** The lines an Undo of `change` puts back: the ones it touched as they were, and none it added. */
export function undoOf(change: FfiWeekPlanChange): {
  remove: string[];
  restore: FfiWeekPlanLine[];
} {
  const had = new Set(change.before.map((l) => l.id));
  return {
    remove: change.after.filter((l) => !had.has(l.id)).map((l) => l.id),
    restore: change.before,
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
