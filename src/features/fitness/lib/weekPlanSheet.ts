import {
  FfiWeekPlanCommand,
  FfiWeekPlanField,
  type FfiWeekPlanDraft,
  type FfiWeekPlanEntry,
  type FfiWeekPlanFill,
  type FfiWeekPlanLine,
  type FfiWeekPlanStep,
} from 'veloqrs';

import { addLocalDays, formatLocalDate, parseDay } from '@/shared/time/localDay';

/** What the line sheet opens on: the week, the line being edited or none, the saved workouts on offer. */
export interface PlanLineSheetInput {
  /** The Monday of the week the sheet was opened on. */
  week: string;
  line: FfiWeekPlanLine | null;
  /** The day a new line starts on, when it was added from that day's row. */
  day?: string;
  workouts: readonly { id: string; name: string }[];
  /** The sport the library holds most of, which a new line starts on. */
  usualSport?: string | null;
  /** Whether the library has an intervals.icu source, for the help line. */
  hasIntervals?: boolean;
  /** Whether the library has a Garmin source, for the help line. */
  hasGarmin?: boolean;
}

/** What the day sheet opens on: a day, its entries as the engine read them, and what it names. */
export interface PlanDaySheetInput {
  /** The Monday of the week shown. */
  week: string;
  /** The day, or null for the lines on any day of the week. */
  day: string | null;
  entries: readonly FfiWeekPlanEntry[];
}

/** What the day sheet hands back: the entry to change, a move, or an add. */
export type PlanDayAnswer =
  | { kind: 'add' }
  | { kind: 'edit'; line: FfiWeekPlanLine }
  | { kind: 'next-day'; line: FfiWeekPlanLine };

/** What the fill sheet opens on: the week filled and the preview the engine answered. */
export interface PlanFillSheetInput {
  week: string;
  /** The Monday of the current week, so the button names the week filled when it is another. */
  thisWeek?: string;
  fill: FfiWeekPlanFill;
}

/** What the line sheet holds while it is open. */
export interface LineForm {
  text: string;
  sport: string;
  savedWorkoutId: string | null;
  /** Days after the Monday, 0 to 6, or null for any day of the week. */
  dayOffset: number | null;
  /** The line goes to the week after the one the sheet was opened on. */
  nextWeek: boolean;
  /** A moved line takes every later dated line with it, of every sport. */
  withLater: boolean;
  /** The athlete's yes to the steps, or null while the switch is left as the line has it. */
  follow: boolean | null;
}

/** The longest line text the engine takes, in characters. */
export const WEEK_PLAN_TEXT_LIMIT = 200;

/** The sport of a line that holds a saved workout. */
export const STRENGTH_SPORT = 'WeightTraining';

/** The sport an added line starts on when the library holds no activity. */
export const DEFAULT_LINE_SPORT = 'Ride';

function dayNumber(day: string): number {
  const parts = parseDay(day);
  return parts ? Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000 : Number.NaN;
}

function shiftDay(day: string, days: number): string {
  const parts = parseDay(day);
  if (!parts) return day;
  return formatLocalDate(addLocalDays(new Date(parts.year, parts.month - 1, parts.day), days));
}

/** The Monday of the week a line saves to: the next week's while Next week is on. */
export function savedWeek(monday: string, nextWeek: boolean): string {
  return nextWeek ? shiftDay(monday, 7) : monday;
}

/** Whole days from `monday` to `day`, or null when the line has no day. */
export function dayOffsetOf(monday: string, day: string | undefined): number | null {
  if (day == null) return null;
  return dayNumber(day) - dayNumber(monday);
}

/** The sheet's fields for `line`, or for a new line when there is none. */
export function lineForm(
  monday: string,
  line: FfiWeekPlanLine | null,
  day?: string,
  usualSport?: string | null
): LineForm {
  return {
    text: line?.text ?? '',
    sport: line?.sport ?? usualSport ?? DEFAULT_LINE_SPORT,
    savedWorkoutId: line?.savedWorkoutId ?? null,
    dayOffset: dayOffsetOf(monday, line ? line.day : day),
    nextWeek: false,
    withLater: false,
    follow: null,
  };
}

/** Whether two readings are the same steps, whatever words they came from. */
function sameShape(a: readonly FfiWeekPlanStep[], b: readonly FfiWeekPlanStep[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (step, i) =>
        step.rest === b[i]?.rest && step.seconds === b[i]?.seconds && step.metres === b[i]?.metres
    )
  );
}

/**
 * What the Follow these steps switch shows: the athlete's answer once given, otherwise the
 * opened line's yes, which the engine keeps only while the text still reads as the same steps.
 */
export function followShown(
  line: FfiWeekPlanLine | null,
  form: LineForm,
  steps: readonly FfiWeekPlanStep[]
): boolean {
  if (form.follow != null) return form.follow;
  return !!line?.follow && sameShape(line.steps ?? [], steps);
}

/** Whether the form can be saved: a line needs words or a saved workout. */
export function lineHasContent(form: LineForm): boolean {
  return form.text.trim() !== '' || form.savedWorkoutId != null;
}

function draftOf(
  monday: string,
  form: LineForm,
  copiedFromActivityId: string | undefined
): FfiWeekPlanDraft {
  const week = savedWeek(monday, form.nextWeek);
  const draft: FfiWeekPlanDraft = { week, sport: form.sport, text: form.text.trim() };
  if (form.dayOffset != null) draft.day = shiftDay(week, form.dayOffset);
  if (form.savedWorkoutId != null) draft.savedWorkoutId = form.savedWorkoutId;
  if (form.follow != null) draft.follow = form.follow;
  if (copiedFromActivityId != null) draft.copiedFromActivityId = copiedFromActivityId;
  return draft;
}

/**
 * The commands that save the form: an Add for a new line, an Edit for a changed one. A moved
 * line with `withLater` becomes a Move of the days between, after an Edit of whatever else
 * changed on its old day. A form that changes nothing writes nothing.
 */
export function saveCommands(
  monday: string,
  line: FfiWeekPlanLine | null,
  form: LineForm
): FfiWeekPlanCommand[] {
  if (!lineHasContent(form)) return [];
  if (!line)
    return [FfiWeekPlanCommand.Add.new({ draft: draftOf(monday, form, undefined) }) as never];

  const oldOffset = dayOffsetOf(monday, line.day);
  const later =
    form.withLater &&
    oldOffset != null &&
    form.dayOffset != null &&
    !form.nextWeek &&
    form.dayOffset !== oldOffset;
  const draft = draftOf(
    monday,
    later ? { ...form, dayOffset: oldOffset } : form,
    line.copiedFromActivityId
  );
  const unchanged =
    draft.week === line.week &&
    draft.day === line.day &&
    draft.sport === line.sport &&
    draft.text === line.text &&
    draft.savedWorkoutId === line.savedWorkoutId &&
    draft.follow === undefined;
  // No workout id keeps the line's own copy, so taking it off is asked for.
  const clear =
    line.workoutId != null && form.savedWorkoutId == null ? [FfiWeekPlanField.WorkoutId] : [];
  const commands: FfiWeekPlanCommand[] = [];
  if (!unchanged)
    commands.push(FfiWeekPlanCommand.Edit.new({ id: line.id, draft, clear }) as never);
  if (later) {
    commands.push(
      FfiWeekPlanCommand.Move.new({
        id: line.id,
        days: (form.dayOffset ?? 0) - (oldOffset ?? 0),
        withLater: true,
      }) as never
    );
  }
  return commands;
}

/** The command that moves `line` to the day after its own, or null for a line on no day. */
export function nextDayCommand(line: FfiWeekPlanLine): FfiWeekPlanCommand | null {
  if (line.day == null) return null;
  return FfiWeekPlanCommand.Move.new({ id: line.id, days: 1, withLater: false }) as never;
}

/** The Fill that adds the lines of `fill` not in `dropped`, or null when none is kept. */
export function fillCommand(
  fill: FfiWeekPlanFill,
  dropped: ReadonlySet<number>
): FfiWeekPlanCommand | null {
  const drafts = fill.lines.filter((_, index) => !dropped.has(index));
  if (drafts.length === 0) return null;
  const week = drafts[0]?.week ?? '';
  return FfiWeekPlanCommand.Fill.new({ week, drafts }) as never;
}
