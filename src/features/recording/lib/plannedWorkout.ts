import type { FfiStepBlock } from 'veloqrs';
import { fitness } from 'veloqrs';
import { readPlannedWorkouts } from '@/features/home/light';
import { addLocalDays, formatLocalDate } from '@/shared/time/localDay';
import { followablePlan, type PlanLine } from './planFollow';
import { followableLine } from './recordEntry';

/**
 * A planned workout for an event of this week, read once from the engine's stored
 * calendar. A session started from the Plan sheet may belong to another day of the
 * week, so the read covers the week. The caller freezes what it gets: a refresh that
 * lands mid-session, or midnight passing, must not move the plan under the athlete.
 */
export function readPlannedWorkout(
  eventId: number
): { name: string; lines: PlanLine[]; bar: FfiStepBlock[] } | null {
  const now = new Date();
  // Monday to Sunday of this week, whichever day the entry was planned for.
  const monday = addLocalDays(now, -((now.getDay() + 6) % 7));
  return followablePlan(
    readPlannedWorkouts(formatLocalDate(monday), formatLocalDate(addLocalDays(monday, 6))),
    eventId
  );
}

/**
 * The steps of an accepted line of this week's plan, read once when the recording starts and
 * frozen with it. A line not accepted, or one that no longer reads, follows nothing.
 */
export function readLinePlan(
  lineId: string
): { name: string; lines: PlanLine[]; bar: FfiStepBlock[] } | null {
  const lines = fitness.getWeekPlan(formatLocalDate(new Date()));
  return followableLine(lines.find((l) => l.id === lineId));
}
