import {
  fitness,
  FfiWeekPlanCommand,
  FfiWeekPlanField,
  FfiWeekPlanKind,
  FfiWeekPlanPriority,
  type FfiEntryExchangeAnswer,
  type FfiPairCandidate,
  type FfiPlaceRef,
  type FfiUnlinkedReceived,
  type FfiWeekPlanDraft,
  type FfiWeekPlanActivity,
  type FfiWeekPlanEntry,
  type FfiWeekPlanFill,
  type FfiWeekPlanLine,
  type FfiWeekPlanStep,
} from 'veloqrs';

import type { BuilderItem } from './stepsBuilder';
import { weekOf } from './weekPlanView';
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
  /** Whether a new line starts as a race. */
  race?: boolean;
  /** Whether the library has an intervals.icu source, for the help line. */
  hasIntervals?: boolean;
  /** Whether the library has a Garmin source, for the help line. */
  hasGarmin?: boolean;
  /** Whether the plan is kept in step with intervals.icu, so a new line is sent. */
  exchangeOn?: boolean;
  /**
   * A week of a saved plan, which has weekdays and no dates: no date is shown or picked, and no
   * race, repeat, file or reuse is offered.
   */
  template?: boolean;
}

/** What the steps builder opens on: the sport, and the steps the line reads as or the athlete built. */
export interface PlanStepsSheetInput {
  sport: string;
  items: readonly BuilderItem[];
  /**
   * A saved workout the steps are written to on Done. Its coming copies are then offered the
   * change, a box each, with one Undo.
   */
  saved?: { id: string; name: string; today: string };
}

/** What the day sheet opens on: a day, its entries as the engine read them, and what it names. */
export interface PlanDaySheetInput {
  /** The Monday of the week shown. */
  week: string;
  /** The day, or null for the lines on any day of the week. */
  day: string | null;
  entries: readonly FfiWeekPlanEntry[];
  /** Today, which decides whether Start is on offer: only an entry of the current week has it. */
  today: string;
  /** The day's activities no entry answers, opened from one row above Add. */
  otherActivities?: readonly FfiWeekPlanActivity[];
}

/** What the day sheet hands back: the entry to change, a move, or an add. */
export type PlanDayAnswer =
  | { kind: 'add' }
  | { kind: 'start'; entry: FfiWeekPlanEntry }
  | { kind: 'activities' }
  | { kind: 'places'; entry: FfiWeekPlanEntry }
  | { kind: 'edit'; line: FfiWeekPlanLine }
  | { kind: 'next-day'; line: FfiWeekPlanLine }
  | { kind: 'move'; line: FfiWeekPlanLine }
  | { kind: 'copy'; line: FfiWeekPlanLine }
  | {
      kind: 'activity';
      action: ActivityAction;
      entry: FfiWeekPlanEntry;
      /** The activity changed or removed, none for a choice or an addition. */
      activity?: FfiWeekPlanActivity;
    }
  /** A received entry, changed in Veloq only: moved, changed, hidden, or put back. */
  | { kind: 'stand-in-move'; entry: FfiWeekPlanEntry }
  | { kind: 'stand-in-change'; entry: FfiWeekPlanEntry }
  | { kind: 'stand-in-hide'; entry: FfiWeekPlanEntry }
  | { kind: 'event-delete'; entry: FfiWeekPlanEntry }
  | { kind: 'use-original'; entry: FfiWeekPlanEntry }
  /** An own entry said to be the same session as a received one, or said not to be. */
  | { kind: 'same'; entry: FfiWeekPlanEntry; event: FfiUnlinkedReceived }
  | { kind: 'not-same'; entry: FfiWeekPlanEntry }
  /** An answer to where an own entry stands with intervals.icu. */
  | { kind: 'exchange'; entry: FfiWeekPlanEntry; answer: FfiEntryExchangeAnswer };

/** What the move sheet opens on: an entry that moves or is copied, or a whole week that moves. */
export type PlanMoveSheetInput =
  | {
      mode: 'move' | 'copy';
      line: FfiWeekPlanLine;
      /** The Monday of the week the entry is read in, which the stepper starts on. */
      week: string;
    }
  | {
      mode: 'weeks';
      /** The Monday of the week that moves, which the stepper counts from. */
      week: string;
    };

/** The command that moves `line` to a day of `week`, or to any day of it with no day. */
export function moveToCommand(
  line: FfiWeekPlanLine,
  week: string,
  day: string | null
): FfiWeekPlanCommand {
  return FfiWeekPlanCommand.MoveTo.new({
    ids: [line.id],
    week,
    ...(day != null ? { day } : {}),
  }) as never;
}

/** The command that moves `line` to the week after its own, on the same weekday when it has one. */
export function nextWeekCommand(line: FfiWeekPlanLine): FfiWeekPlanCommand {
  const week = shiftDay(line.week, 7);
  return moveToCommand(line, week, line.day != null ? shiftDay(line.day, 7) : null);
}

/** Whole weeks from the week of `from` to the week of `to`. */
export function weeksBetween(from: string, to: string): number {
  return Math.round(daysBetween(from, to) / 7);
}

/** The command that moves the whole week starting `from` to the week starting `to`. */
export function moveWeeksCommand(from: string, to: string): FfiWeekPlanCommand {
  return FfiWeekPlanCommand.MoveWeeks.new({ weeks: [from], by: weeksBetween(from, to) }) as never;
}

/** The command that copies the whole week starting `from` onto the week of `to`. */
export function copyWeeksCommand(from: string, to: string): FfiWeekPlanCommand {
  return FfiWeekPlanCommand.CopyWeeks.new({ weeks: [from], to }) as never;
}

/** The one command that copies `line` to every ticked day, so one Undo takes them all back. */
export function copyToCommand(line: FfiWeekPlanLine, days: readonly string[]): FfiWeekPlanCommand {
  return FfiWeekPlanCommand.CopyTo.new({ ids: [line.id], days: [...days].sort() }) as never;
}

/** What the athlete does to an entry's activities. */
export type ActivityAction = 'choose' | 'change' | 'add' | 'remove';

/** What the activity picker opens on: the entry it fills and the week it starts on. */
export interface PlanActivitySheetInput {
  entry: FfiWeekPlanEntry;
  /** The Monday the list starts on, the entry's own week. */
  week: string;
  today: string;
}

/** What the places sheet opens on: the entry whose fitting routes and sections it lists. */
export interface PlanPlacesSheetInput {
  entry: FfiWeekPlanEntry;
}

/** What the places sheet answers: a place chosen for the entry, or the choice taken off. */
export type PlanPlacesAnswer =
  { kind: 'choose'; place: FfiPlaceRef; name: string } | { kind: 'clear' };

/** The command that chooses `place` for `entry`, or takes its choice off with none. */
export function placeCommand(
  entry: Pick<FfiWeekPlanEntry, 'owner' | 'key'>,
  place: FfiPlaceRef | null
): FfiWeekPlanCommand {
  return FfiWeekPlanCommand.Place.new({
    owner: entry.owner,
    entry: entry.key,
    ...(place ? { place } : {}),
  }) as never;
}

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
  /** The entry's own workout, the line's or one just built, or null while it holds none. */
  workoutId: string | null;
  /** The day, `YYYY-MM-DD`, in any week, or null for any day of the week the sheet opened on. */
  day: string | null;
  /** The athlete's yes to the steps, or null while the switch is left as the line has it. */
  follow: boolean | null;
  /** The time the athlete typed, in seconds, or null while none is. */
  seconds: number | null;
  /** The distance the athlete typed, in metres, or null while none is. */
  metres: number | null;
  /** Local `HH:MM`, or empty. */
  startsAt: string;
  note: string;
  /** Whether the entry is a race, which needs a day and words. */
  race: boolean;
  /** A race's priority. */
  priority: FfiWeekPlanPriority;
  /** A race's goal time, in seconds, or null while none is. */
  goalSeconds: number | null;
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

/** The Monday of the week a form saves to: its day's week, or the week the sheet opened on. */
export function savedWeek(monday: string, form: Pick<LineForm, 'day'>): string {
  return form.day ? weekOf(form.day).monday : monday;
}

/** Whole days from `from` to `to`. */
function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

/** The sheet's fields for `line`, or for a new line when there is none. */
export function lineForm(
  _monday: string,
  line: FfiWeekPlanLine | null,
  day?: string,
  usualSport?: string | null,
  race?: boolean
): LineForm {
  return {
    text: line?.text ?? '',
    sport: line?.sport ?? usualSport ?? DEFAULT_LINE_SPORT,
    savedWorkoutId: line?.savedWorkoutId ?? null,
    workoutId: line?.workoutId ?? null,
    day: (line ? line.day : day) ?? null,
    follow: null,
    seconds: line?.plannedSeconds ?? null,
    metres: line?.plannedMetres ?? null,
    startsAt: line?.startsAt ?? '',
    note: line?.note ?? '',
    race: line ? line.kind === FfiWeekPlanKind.Race : (race ?? false),
    priority: line?.priority ?? FfiWeekPlanPriority.A,
    goalSeconds: line?.goalSeconds ?? null,
  };
}

/** What Add another leaves: the sport kept, the rest cleared, and the day after on a dated form. */
export function nextEntryForm(monday: string, form: LineForm): LineForm {
  const blank = lineForm(monday, null, undefined, form.sport);
  return form.day ? { ...blank, day: shiftDay(form.day, 1) } : blank;
}

/** Whether the form holds a field that lives under More, so More opens by itself. */
export function hasMoreFields(form: LineForm): boolean {
  return (
    form.seconds != null ||
    form.metres != null ||
    form.startsAt !== '' ||
    form.note.trim() !== '' ||
    form.race
  );
}

/** Whether a start time reads as local `HH:MM`. */
export function startsAtValid(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** The sum of the steps' times when every one is timed, else null. */
export function stepsSeconds(steps: readonly FfiWeekPlanStep[]): number | null {
  if (steps.length === 0 || steps.some((step) => step.seconds == null)) return null;
  return steps.reduce((sum, step) => sum + (step.seconds ?? 0), 0);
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

/** Whether the form holds a session: words, a saved workout, a time or a distance. */
export function lineHasContent(form: LineForm): boolean {
  return (
    form.text.trim() !== '' ||
    form.savedWorkoutId != null ||
    form.workoutId != null ||
    form.seconds != null ||
    form.metres != null
  );
}

/** Whether a race still needs a date: it holds a day, so an any-day entry cannot be one. */
export function raceNeedsDay(form: Pick<LineForm, 'race' | 'day'>): boolean {
  return form.race && form.day == null;
}

/** Whether the form can be saved: a session or a dated race, and a start time that reads, if one is given. */
export function lineCanSave(form: LineForm): boolean {
  if (raceNeedsDay(form) || (form.race && form.text.trim() === '')) return false;
  return lineHasContent(form) && (form.startsAt === '' || startsAtValid(form.startsAt));
}

/** Whether the form differs from the one the sheet opened with, so closing it asks first. */
export function formChanged(opened: LineForm, form: LineForm): boolean {
  return (Object.keys(opened) as (keyof LineForm)[]).some((key) => opened[key] !== form[key]);
}

function draftOf(
  monday: string,
  form: LineForm,
  copiedFromActivityId: string | undefined,
  heldWorkoutId: string | null
): FfiWeekPlanDraft {
  const week = savedWeek(monday, form);
  const draft: FfiWeekPlanDraft = { week, sport: form.sport, text: form.text.trim() };
  if (form.day != null) draft.day = form.day;
  if (form.savedWorkoutId != null) draft.savedWorkoutId = form.savedWorkoutId;
  // The line's own workout is sent only when it is another, which the engine copies in.
  if (form.workoutId != null && form.workoutId !== heldWorkoutId && form.savedWorkoutId == null) {
    draft.workoutId = form.workoutId;
  }
  if (form.follow != null) draft.follow = form.follow;
  if (form.race) {
    draft.kind = FfiWeekPlanKind.Race;
    draft.priority = form.priority;
    if (form.goalSeconds != null) draft.goalSeconds = form.goalSeconds;
  }
  if (copiedFromActivityId != null) draft.copiedFromActivityId = copiedFromActivityId;
  return draft;
}

/** Whether an edit, move or remove reaches the entry alone or the later ones of its series too. */
export type SeriesScope = 'one' | 'later';

/** How many entries "this and later ones" reaches for `line`, itself included, or 0 for a line alone. Throws the engine's error. */
export function seriesReach(line: FfiWeekPlanLine | null, today: string): number {
  if (!line?.seriesId) return 0;
  return fitness.weekPlanSeriesReach(line.id, today);
}

/** A series' reach, or `unknown` when the engine could not answer, which still offers the choice. */
export type SeriesReach = number | 'unknown';

/** The reach for a screen: a failed read leaves the "this and later" choice on offer, uncounted. */
export function seriesReachOrUnknown(line: FfiWeekPlanLine | null, today: string): SeriesReach {
  try {
    return seriesReach(line, today);
  } catch {
    return 'unknown';
  }
}

/** Whether a series reach offers "this and later ones": more than the entry itself, or not known. */
export function reachOffersLater(reach: SeriesReach): boolean {
  return reach === 'unknown' || reach > 1;
}

/** The most weeks one repeat covers, which the engine refuses past. */
export const MAX_REPEAT_WEEKS = 52;

/** The Repeats row: every week or second week, on which weekdays (0 is Monday), for how many weeks. */
export interface RepeatForm {
  on: boolean;
  every: 1 | 2;
  days: readonly number[];
  weeks: number;
}

export const NO_REPEAT: RepeatForm = { on: false, every: 1, days: [], weeks: 4 };

function newDraft(monday: string, form: LineForm): FfiWeekPlanDraft {
  const draft = draftOf(monday, form, undefined, null);
  if (form.seconds != null) draft.plannedSeconds = form.seconds;
  if (form.metres != null) draft.plannedMetres = form.metres;
  if (form.startsAt !== '') draft.startsAt = form.startsAt;
  if (form.note.trim() !== '') draft.note = form.note.trim();
  return draft;
}

/**
 * The Repeat for the form, or null while the row is off or the form cannot be saved. A stored
 * session becomes the first of the series, a new one is written with it. An entry on no day
 * repeats on no day, so it names no weekdays.
 */
export function repeatCommand(
  monday: string,
  line: FfiWeekPlanLine | null,
  form: LineForm,
  repeat: RepeatForm
): FfiWeekPlanCommand | null {
  if (!repeat.on || !lineCanSave(form)) return null;
  const draft = line
    ? draftOf(monday, form, line.copiedFromActivityId, line.workoutId ?? null)
    : newDraft(monday, form);
  return FfiWeekPlanCommand.Repeat.new({
    ...(line ? { id: line.id } : {}),
    draft,
    every: repeat.every,
    days: form.day != null ? [...repeat.days] : [],
    weeks: repeat.weeks,
  }) as never;
}

/** The move of `line` and the later ones of its series to `week`, `day`, each by the same days. */
export function moveSeriesCommand(
  line: FfiWeekPlanLine,
  week: string,
  day: string | null,
  today: string
): FfiWeekPlanCommand | null {
  // A series moves by a number of days, so an entry on a day has no "any day" to land on.
  if (line.day != null && day == null) return null;
  const days =
    line.day != null && day != null
      ? daysBetween(line.day, day)
      : weeksBetween(line.week, week) * 7;
  return FfiWeekPlanCommand.MoveSeries.new({ id: line.id, days, today }) as never;
}

/** The Remove of `line`, with the later ones of its series when `today` is given. */
export function removeCommand(line: FfiWeekPlanLine, today?: string | null): FfiWeekPlanCommand {
  return (
    today != null
      ? FfiWeekPlanCommand.RemoveSeries.new({ id: line.id, today })
      : FfiWeekPlanCommand.Remove.new({ id: line.id })
  ) as never;
}

/** The Steps for `line`, with the later ones of its series when `today` is given. */
export function stepsCommandFor(
  line: FfiWeekPlanLine,
  body: string,
  today?: string | null
): FfiWeekPlanCommand {
  return (
    today != null
      ? FfiWeekPlanCommand.StepsSeries.new({ id: line.id, body, today })
      : FfiWeekPlanCommand.Steps.new({ id: line.id, body })
  ) as never;
}

/** A new line that holds the built steps, so one Undo takes the line and its workout away. */
export function addStepsCommand(monday: string, form: LineForm, body: string): FfiWeekPlanCommand {
  return FfiWeekPlanCommand.AddSteps.new({ draft: newDraft(monday, form), body }) as never;
}

/**
 * The commands that save the form: an Add for a new line, an Edit for a changed one, an
 * EditSeries when `seriesToday` is given. Moving with the later entries is the move sheet's.
 * A form that changes nothing writes nothing.
 */
export function saveCommands(
  monday: string,
  line: FfiWeekPlanLine | null,
  form: LineForm,
  seriesToday?: string | null
): FfiWeekPlanCommand[] {
  if (!lineCanSave(form)) return [];
  if (!line) return [FfiWeekPlanCommand.Add.new({ draft: newDraft(monday, form) }) as never];

  const draft = draftOf(monday, form, line.copiedFromActivityId, line.workoutId ?? null);
  const clear: FfiWeekPlanField[] = [];
  // No workout id keeps the line's own copy, so taking it off is asked for.
  if (line.workoutId != null && form.savedWorkoutId == null && form.workoutId == null) {
    clear.push(FfiWeekPlanField.WorkoutId);
  }
  // An optional field goes only when it changed, and an emptied one goes in `clear`.
  let optionalChanged = false;
  if (form.seconds !== (line.plannedSeconds ?? null)) {
    optionalChanged = true;
    if (form.seconds == null) clear.push(FfiWeekPlanField.PlannedSeconds);
    else draft.plannedSeconds = form.seconds;
  }
  if (form.metres !== (line.plannedMetres ?? null)) {
    optionalChanged = true;
    if (form.metres == null) clear.push(FfiWeekPlanField.PlannedMetres);
    else draft.plannedMetres = form.metres;
  }
  if (form.startsAt !== (line.startsAt ?? '')) {
    optionalChanged = true;
    if (form.startsAt === '') clear.push(FfiWeekPlanField.StartsAt);
    else draft.startsAt = form.startsAt;
  }
  const wasRace = line.kind === FfiWeekPlanKind.Race;
  if (form.race !== wasRace) {
    optionalChanged = true;
    if (!form.race) {
      // The words, time and distance stay. The priority and the goal go by name.
      draft.kind = FfiWeekPlanKind.Session;
      clear.push(FfiWeekPlanField.Priority, FfiWeekPlanField.GoalSeconds);
    }
  } else if (form.race) {
    if (form.priority !== line.priority) optionalChanged = true;
    if (form.goalSeconds !== (line.goalSeconds ?? null)) {
      optionalChanged = true;
      if (form.goalSeconds == null) clear.push(FfiWeekPlanField.GoalSeconds);
    }
  }
  if (form.note.trim() !== line.note.trim()) {
    optionalChanged = true;
    if (form.note.trim() === '') clear.push(FfiWeekPlanField.Note);
    else draft.note = form.note.trim();
  }
  const unchanged =
    !optionalChanged &&
    draft.week === line.week &&
    draft.day === line.day &&
    draft.sport === line.sport &&
    draft.text === line.text &&
    draft.savedWorkoutId === line.savedWorkoutId &&
    draft.workoutId === undefined &&
    draft.follow === undefined &&
    clear.length === 0;
  const commands: FfiWeekPlanCommand[] = [];
  if (!unchanged) {
    commands.push(
      (seriesToday != null
        ? FfiWeekPlanCommand.EditSeries.new({ id: line.id, draft, clear, today: seriesToday })
        : FfiWeekPlanCommand.Edit.new({ id: line.id, draft, clear })) as never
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

/**
 * Whether an entry offers Start: a session or race of the current week that nothing has
 * answered. Start moves nothing, so a day before or after today does not matter.
 */
export function canStartEntry(
  entry: Pick<FfiWeekPlanEntry, 'activities' | 'eventId' | 'line'>,
  week: string,
  today: string
): boolean {
  const thisWeek = weekOf(today).monday;
  return (
    week === thisWeek && entry.activities.length === 0 && (entry.eventId != null || !!entry.line)
  );
}

/** Whether an entry is a session or a race, which an activity can answer. */
export function answerable(entry: Pick<FfiWeekPlanEntry, 'race' | 'line'>): boolean {
  return entry.race || !entry.line || entry.line.kind === FfiWeekPlanKind.Session;
}

/**
 * Whether the day sheet's Activity row says Choose: an unanswered session or race of today or a
 * past day. An entry on any day takes its week's Monday as its day, and a day ahead stays blank.
 */
export function canChooseActivity(
  entry: Pick<FfiWeekPlanEntry, 'activities' | 'race' | 'line'>,
  day: string | null,
  week: string,
  today: string
): boolean {
  return answerable(entry) && entry.activities.length === 0 && (day ?? week) <= today;
}

/** The commands for one choice: each is one change, so one Undo takes it back. */
export function activityCommands(
  action: ActivityAction,
  entry: Pick<FfiWeekPlanEntry, 'owner' | 'key'>,
  picked: Pick<FfiPairCandidate, 'id'> | null,
  replaced: Pick<FfiWeekPlanActivity, 'id'> | undefined
): FfiWeekPlanCommand[] {
  const commands: FfiWeekPlanCommand[] = [];
  if ((action === 'change' || action === 'remove') && replaced) {
    commands.push(FfiWeekPlanCommand.Part.new({ activityId: replaced.id }) as never);
  }
  if (action !== 'remove' && picked) {
    commands.push(
      FfiWeekPlanCommand.Assign.new({
        activityId: picked.id,
        owner: entry.owner,
        entry: entry.key,
      }) as never
    );
  }
  return commands;
}
