import {
  FfiPlanEntryKind,
  type FfiPlanWeekActivity,
  type FfiPlanWeekEntry,
  type FfiWeekPlanActivity,
  type FfiWeekPlanEntry,
} from 'veloqrs';

import type { DayActivity } from '@/features/activity/light';
import { toActivityType } from '@/types';

/** Whether an entry is something to do, so it shows planned and done figures. */
export function hasFigures(entry: FfiPlanWeekEntry): boolean {
  return entry.kind === FfiPlanEntryKind.Race || entry.kind === FfiPlanEntryKind.Session;
}

/**
 * Whether an entry's time to be done has passed: its last day, or the week's Sunday for one on any
 * day, is before `today`. Such an entry with nothing paired shows the absent mark, an entry ahead
 * shows nothing.
 */
export function entryPassed(entry: FfiPlanWeekEntry, sunday: string, today: string): boolean {
  const last = entry.lastDay ?? entry.firstDay ?? sunday;
  return last < today;
}

/**
 * The day sheet's entries for a day of the Plan screen's read. The sheet reads the card's entry
 * shape, which these carry field for field.
 */
export function daySheetEntries(entries: readonly FfiPlanWeekEntry[]): FfiWeekPlanEntry[] {
  return entries.map((entry) => ({
    key: entry.key,
    owner: entry.owner,
    editable: entry.mayChange,
    sport: entry.sport,
    name: entry.name,
    ...(entry.line ? { line: entry.line } : {}),
    race: entry.kind === FfiPlanEntryKind.Race,
    ...(entry.priority != null ? { priority: entry.priority } : {}),
    bar: [],
    activities: daySheetActivities(entry.activities),
    ...(entry.beside ? { beside: entry.beside } : {}),
    ...(entry.plannedSeconds != null ? { plannedMovingTime: entry.plannedSeconds } : {}),
    ...(entry.plannedMetres != null ? { plannedDistance: entry.plannedMetres } : {}),
    ...(entry.startsAt != null ? { startsAt: entry.startsAt } : {}),
    ...(entry.changedHere ? { changedHere: entry.changedHere } : {}),
    ...(entry.place ? { place: entry.place } : {}),
  }));
}

/** The day sheet's activities for activities of the Plan screen's read, in the card's shape. */
export function daySheetActivities(
  activities: readonly FfiPlanWeekActivity[]
): FfiWeekPlanActivity[] {
  return activities.map((activity) => ({
    id: activity.id,
    name: activity.name,
    movingTime: activity.movingTime,
    distance: activity.distance,
    sportType: activity.sportType,
    trainingLoad: activity.trainingLoad ?? 0,
    // The read carries the day and no clock time.
    startDateLocal: '',
    ...(activity.sourcePaired ? { sourcePaired: true } : {}),
  }));
}

/** An activity on no entry as the day's activities sheet lists it. */
export function dayActivityOf(activity: FfiPlanWeekActivity): DayActivity {
  return {
    id: activity.id,
    name: activity.name,
    type: toActivityType(activity.sportType),
    load: activity.trainingLoad ?? 0,
    // The read carries the day and no clock time, so the sheet prints the absent mark for it.
    startDateLocal: '',
    movingTime: activity.movingTime,
    distance: activity.distance,
  };
}
