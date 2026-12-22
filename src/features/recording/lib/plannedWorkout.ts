import type { FfiStepBlock } from 'veloqrs';
import { fitness } from 'veloqrs';
import { readPlannedWorkouts } from '@/features/home/light';
import { formatLocalDate } from '@/shared/time/localDay';
import { followablePlan, type PlanLine } from './planFollow';
import { followableLine } from './recordEntry';

/**
 * Today's planned workout for an event, read once from the engine's stored
 * calendar. The caller freezes what it gets: a refresh that lands mid-session,
 * or midnight passing, must not move the plan under the athlete.
 */
export function readPlannedWorkout(
  eventId: number
): { name: string; lines: PlanLine[]; bar: FfiStepBlock[] } | null {
  const today = formatLocalDate(new Date());
  return followablePlan(readPlannedWorkouts(today, today), eventId);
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
