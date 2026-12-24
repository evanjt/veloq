import { fitness, type FfiWeekPlanLine } from 'veloqrs';

import { getMonday, parseDayString } from '@/shared/format/format';
import { formatLocalDate } from '@/shared/time/localDay';

/** The athlete's own week plan lines on `today`, in the order they were added. */
export function readTodayPlanLines(today: string): FfiWeekPlanLine[] {
  const monday = formatLocalDate(getMonday(parseDayString(today)));
  return fitness.getWeekPlan(monday).filter((line) => line.day === today);
}

/** Whether a recording has been made from a line of the week plan, so the line is done. */
export function isAnsweredLine(line: FfiWeekPlanLine): boolean {
  return line.recordedActivityId != null;
}
