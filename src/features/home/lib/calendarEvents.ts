/**
 * Read stored calendar events over a date window.
 *
 * The Rust sync replaces a whole window rather than upserting into it, so an
 * event cancelled on intervals.icu disappears here too.
 */
import { fitness, FfiPlanOwner, FfiPlannedCategory, sync, type FfiPlannedEvent } from 'veloqrs';
import { dayEndEpochSeconds, dayStartEpochSeconds } from '@/shared/time/startDate';

/**
 * The engine stamps each event's `start_date_local` as wall clock read as UTC,
 * so the window is built the same way. Local midnight as a true instant slides
 * it by the device offset.
 */
export function readCalendarEvents(oldest: string, newest: string): FfiPlannedEvent[] {
  return fitness.getPlannedEvents(dayStartEpochSeconds(oldest), dayEndEpochSeconds(newest));
}

/**
 * Asks the engine to pull the calendar for a window from intervals.icu. The refresh stores the window
 * and announces it, so a reader re-reads once it has run.
 */
export function refreshPlannedWorkouts(oldest: string, newest: string): void {
  sync.syncCalendarEvents(oldest, newest);
}

/**
 * The source's planned workouts over a date window. The calendar also holds notes,
 * targets, races and seasons, and none of those is a workout to follow. The
 * athlete's own week plan lines are left out: a start from one of them carries
 * no paired event and joins the recording to the line, which these callers do
 * not do.
 */
export function readPlannedWorkouts(oldest: string, newest: string): FfiPlannedEvent[] {
  return readCalendarEvents(oldest, newest).filter(
    (e) => e.category === FfiPlannedCategory.Workout && e.owner === FfiPlanOwner.Source
  );
}

/**
 * Whether an activity has answered a source's planned workout. The source pairs the two, and the
 * engine carries that pairing as given; no screen matches by day or sport.
 */
export function isAnsweredWorkout(event: FfiPlannedEvent): boolean {
  return event.pairedActivityId != null;
}
