import { fitness, FfiPlannedCategory, type FfiPlannedEvent } from 'veloqrs';

import { getMonday, parseDayString } from '@/shared/format/format';
import { dayEndEpochSeconds, dayStartEpochSeconds, addDaysToDay } from '@/shared/time/startDate';
import { formatLocalDate } from '@/shared/time/localDay';
import { answerForEntry, sameAnswer, type PlanAnswer } from './planAnswer';

/** A sheet row offers sessions and races, never a note, a target or a season. */
function isAnswerable(event: FfiPlannedEvent): boolean {
  return (
    event.category === FfiPlannedCategory.Workout || event.category === FfiPlannedCategory.Race
  );
}

/**
 * This week's entries, own and received, as the engine lists them. `today` is `YYYY-MM-DD`. An
 * entry an activity has answered is kept in the list so the entry a recording started from
 * still reads by name, and `isOpenEntry` tells the two apart.
 */
export function readWeekEntries(today: string): FfiPlannedEvent[] {
  const monday = formatLocalDate(getMonday(parseDayString(today)));
  const sunday = addDaysToDay(monday, 6);
  return fitness
    .getPlannedEvents(dayStartEpochSeconds(monday), dayEndEpochSeconds(sunday))
    .filter(isAnswerable);
}

/** Whether no activity has answered the entry, by the engine's own read of who paired it. */
export function isOpenEntry(event: FfiPlannedEvent): boolean {
  return event.pairedActivityId == null;
}

/** The entry an answer names, among the week's. */
export function entryForAnswer(
  entries: readonly FfiPlannedEvent[],
  answer: PlanAnswer | null
): FfiPlannedEvent | undefined {
  if (answer?.kind !== 'entry') return undefined;
  return entries.find((entry) => sameAnswer(answerForEntry(entry), answer));
}

/**
 * Whether the review draws a Plan row: the recording came from an entry, or this week holds an
 * open one.
 */
export function drawsPlanRow(
  entries: readonly FfiPlannedEvent[],
  started: PlanAnswer | null
): boolean {
  return started !== null || entries.some(isOpenEntry);
}
