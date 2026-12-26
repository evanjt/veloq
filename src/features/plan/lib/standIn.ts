import {
  FfiEntryExchangeState,
  FfiStandInField,
  FfiWeekPlanCommand,
  type FfiStandInChange,
  type FfiWeekPlanEntry,
} from 'veloqrs';

/** What the sheet for a received entry opens on: the entry, its day, and what it changes. */
export interface PlanStandInSheetInput {
  mode: 'move' | 'change';
  entry: FfiWeekPlanEntry;
  /** The day the entry is drawn on, or null for one on any day. */
  day: string | null;
  /** The Monday of the week the entry is read in, which the stepper starts on. */
  week: string;
}

/** The fields the change sheet holds while it is open. */
export interface StandInForm {
  name: string;
  /** Seconds, or null while none is planned. */
  seconds: number | null;
  /** Local `HH:MM`, or empty. */
  startsAt: string;
  words: string;
}

/** The change sheet's fields for a received entry, as it is drawn now. */
export function standInForm(entry: FfiWeekPlanEntry): StandInForm {
  return {
    name: entry.name,
    seconds: entry.plannedMovingTime ?? null,
    startsAt: entry.startsAt ?? '',
    words: entry.description ?? '',
  };
}

/** The one command that moves a received entry to `day`, in Veloq only. */
export function standInMoveCommand(entry: FfiWeekPlanEntry, day: string): FfiWeekPlanCommand {
  return FfiWeekPlanCommand.StandIn.new({
    eventId: entry.key,
    change: { day },
    restore: [],
  }) as never;
}

/**
 * The one command that changes a received entry in Veloq only, or null when the form changes
 * nothing. Only what differs from the opened form goes, and an emptied time or start time goes
 * back to the source's own. The words go whole: the engine keeps only the part that differs.
 */
export function standInChangeCommand(
  entry: FfiWeekPlanEntry,
  opened: StandInForm,
  form: StandInForm
): FfiWeekPlanCommand | null {
  const change: FfiStandInChange = {};
  const restore: FfiStandInField[] = [];
  if (form.name.trim() !== opened.name.trim() && form.name.trim() !== '') {
    change.name = form.name.trim();
  }
  if (form.seconds !== opened.seconds) {
    if (form.seconds != null && form.seconds > 0) change.plannedSeconds = form.seconds;
    else restore.push(FfiStandInField.PlannedSeconds);
  }
  if (form.startsAt !== opened.startsAt) {
    if (form.startsAt === '') restore.push(FfiStandInField.StartsAt);
    else change.startsAt = form.startsAt;
  }
  if (form.words !== opened.words) change.words = form.words;
  if (Object.keys(change).length === 0 && restore.length === 0) return null;
  return FfiWeekPlanCommand.StandIn.new({ eventId: entry.key, change, restore }) as never;
}

/**
 * Whether a change to a received entry goes to intervals.icu, as the engine answers it: the plan is
 * kept in step, the event is not locked there, and no earlier change waits in Veloq only.
 */
export function standInGoesThere(entry: FfiWeekPlanEntry): boolean {
  switch (entry.exchange?.state) {
    case FfiEntryExchangeState.Received:
    case FfiEntryExchangeState.Waiting:
    case FfiEntryExchangeState.ChangedOnBoth:
    case FfiEntryExchangeState.Refused:
      return true;
    default:
      return false;
  }
}

/**
 * Whether a change to a received entry asks first: it goes to intervals.icu, someone else made the
 * event, and it changes the name, the words or the steps.
 */
export function standInAsksFirst(entry: FfiWeekPlanEntry, command: FfiWeekPlanCommand): boolean {
  if (!standInGoesThere(entry) || !entry.exchange?.askFirst) return false;
  if (command.tag !== 'StandIn') return false;
  const { change } = command.inner;
  return change.name != null || change.words != null || change.steps != null;
}

/** The one command that hides a received entry in Veloq. */
export function standInHideCommand(entry: FfiWeekPlanEntry): FfiWeekPlanCommand {
  return FfiWeekPlanCommand.Hide.new({ eventId: entry.key }) as never;
}

/** The one command that deletes a received entry on intervals.icu, once its Undo has gone. */
export function eventDeleteCommand(entry: FfiWeekPlanEntry): FfiWeekPlanCommand {
  return FfiWeekPlanCommand.DeleteEvent.new({ eventId: entry.key }) as never;
}

/** Whether a received entry may be deleted on intervals.icu: the exchange is on and the engine allows it. */
export function mayDeleteEvent(entry: FfiWeekPlanEntry): boolean {
  return !entry.line && entry.exchange?.mayDelete === true;
}

/** The one command that takes every change made in Veloq off a received entry. */
export function originalCommand(entry: FfiWeekPlanEntry): FfiWeekPlanCommand {
  return FfiWeekPlanCommand.UseOriginal.new({ eventId: entry.key }) as never;
}

/** The one command that says an own entry and a received event are the same session. */
export function sameCommand(lineId: string, eventId: string): FfiWeekPlanCommand {
  return FfiWeekPlanCommand.Same.new({ lineId, eventId }) as never;
}

/** The one command that says an own entry is not the same as its received event. */
export function notSameCommand(lineId: string): FfiWeekPlanCommand {
  return FfiWeekPlanCommand.NotSame.new({ lineId }) as never;
}
