import {
  FfiWeekPlanCommand,
  type FfiActivityPlanEntry,
  type FfiPlanWeek,
  type FfiWeekPlanDraft,
  type FfiWeekPlanEntry,
} from 'veloqrs';

import { daySheetEntries } from '@/features/plan';

import { answerable } from './weekPlanSheet';

/** The activity a plan entry is chosen for, as the page knows it. */
export interface ActivityPlanSubject {
  id: string;
  name: string;
  sport: string;
  /** The local day it started on. */
  day: string;
}

/** What the activity's plan sheet opens on. */
export interface PlanForActivitySheetInput {
  subject: ActivityPlanSubject;
  /** The entry the activity answers now, which the sheet marks and can part it from. */
  current: FfiActivityPlanEntry | null;
  /** Any day of the week the list starts on. */
  week: string;
  today: string;
}

export type PlanForActivityChoice =
  { kind: 'entry'; entry: FfiWeekPlanEntry } | { kind: 'new' } | { kind: 'none' };

/**
 * The entries of a week an activity can answer, in the Plan screen's order with the activity's own
 * day first. A note, time away or availability is not one.
 */
export function entriesForActivity(week: FfiPlanWeek, ownDay: string): FfiWeekPlanEntry[] {
  const own = week.days.filter((slot) => slot.day === ownDay);
  const rest = week.days.filter((slot) => slot.day !== ownDay);
  return [...own, ...rest].flatMap((slot) => daySheetEntries(slot.entries).filter(answerable));
}

/**
 * The line "New entry from this activity" adds: the activity's day, sport and name. Nothing was
 * planned, so no time or distance is sent.
 */
export function newEntryDraft(subject: ActivityPlanSubject): FfiWeekPlanDraft {
  return { week: subject.day, day: subject.day, sport: subject.sport, text: subject.name };
}

/** The commands for one choice. Each is one change, so one Undo takes it back. */
export function activityPlanCommands(
  choice: PlanForActivityChoice,
  subject: ActivityPlanSubject
): FfiWeekPlanCommand[] {
  switch (choice.kind) {
    case 'entry':
      return [
        FfiWeekPlanCommand.Assign.new({
          activityId: subject.id,
          owner: choice.entry.owner,
          entry: choice.entry.key,
        }) as never,
      ];
    case 'new':
      return [
        FfiWeekPlanCommand.AddFor.new({
          activityId: subject.id,
          draft: newEntryDraft(subject),
        }) as never,
      ];
    default:
      return [FfiWeekPlanCommand.Part.new({ activityId: subject.id }) as never];
  }
}
