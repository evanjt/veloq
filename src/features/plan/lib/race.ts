import type { TFunction } from 'i18next';
import {
  FfiPlanEntryKind,
  type FfiPlanOwner,
  type FfiPlanRace,
  type FfiPlanWeekEntry,
  type FfiWeekPlanEntry,
  type FfiWeekPlanLine,
} from 'veloqrs';

import { ABSENT } from '@/shared/format/absent';

import { daySheetEntries } from './planWeek';

/** What the race sheet opens on: the race by its owner and key, in the week that holds it. */
export interface PlanRaceSheetInput {
  owner: FfiPlanOwner;
  key: string;
  /** The Monday of the week holding the race. */
  week: string;
  /** The athlete's own day, which the days to go count from. */
  today: string;
}

/** What the race sheet hands back. */
export type PlanRaceAnswer =
  | { kind: 'edit'; line: FfiWeekPlanLine }
  | { kind: 'start'; entry: FfiWeekPlanEntry }
  | { kind: 'choose'; entry: FfiWeekPlanEntry }
  /** The Weeks view, with this Monday's week at its foot. */
  | { kind: 'weeks'; week: string };

/** Whether a tap on an entry opens the race sheet rather than its day. */
export function opensRace(entry: Pick<FfiPlanWeekEntry, 'kind'>): boolean {
  return entry.kind === FfiPlanEntryKind.Race;
}

/** The days to go as the sheet words them: "Today" on race day, "Past" after, a count ahead. */
export function daysToGoText(race: Pick<FfiPlanRace, 'day' | 'daysToGo'>, t: TFunction): string {
  if (race.day == null) return ABSENT;
  if (race.daysToGo == null) return t('plan.race.past');
  if (race.daysToGo === 0) return t('plan.race.today');
  return t('plan.race.daysToGo', { count: race.daysToGo });
}

/** The race as the day sheet's entry shape, which Start and Choose activity act on. */
export function raceSheetEntry(race: Pick<FfiPlanRace, 'entry' | 'eventId'>): FfiWeekPlanEntry {
  const [entry] = daySheetEntries([race.entry]);
  return {
    ...(entry as FfiWeekPlanEntry),
    ...(race.eventId != null ? { eventId: race.eventId } : {}),
  };
}
