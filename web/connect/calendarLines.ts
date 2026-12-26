// The writes the calendar makes to the athlete's own week plan, and the writes that take each back.
// The engine owns the list: each ask here is one of its commands, and an undo is read off what the
// engine answered, so a line put back is the line it held. Pure, so a test drives it.

import { PLAN_LINE_SPORTS } from '@/shared/activity/planLineSports';

import type { WeekLine } from './calendarPage';
import type { Write } from './useBatch';
import type { Methods } from './schema';

export type LineDraft = Methods['calendar.weekAdd']['params']['draft'];
type LineField = Methods['calendar.weekEdit']['params']['clear'][number];
type Change = Methods['calendar.weekAdd']['result'];

/**
 * The sports the add form offers: the phone's own list, with `start` ahead of it when `start` is
 * none of them, so a line that holds another sport still shows it and no free word can be typed.
 */
export function lineSportChoices(start: string): readonly string[] {
  return PLAN_LINE_SPORTS.some((known) => known === start)
    ? PLAN_LINE_SPORTS
    : [start, ...PLAN_LINE_SPORTS];
}

/** The draft a line would be written from, every field it holds, with `changes` applied. */
export function draftOf(line: WeekLine, changes: Partial<LineDraft> = {}): LineDraft {
  return {
    week: line.week,
    day: line.day,
    sport: line.sport,
    text: line.text,
    savedWorkoutId: line.savedWorkoutId,
    copiedFromActivityId: line.copiedFromActivityId,
    follow: null,
    kind: line.kind,
    endDay: line.endDay,
    startsAt: line.startsAt,
    plannedSeconds: line.plannedSeconds,
    plannedMetres: line.plannedMetres,
    targetLoad: line.targetLoad,
    note: line.note,
    workoutId: line.workoutId,
    priority: line.priority,
    goalSeconds: line.goalSeconds,
    seriesId: line.seriesId,
    onlyInVeloq: line.onlyInVeloq,
    ...changes,
  };
}

/**
 * The fields a line holds empty. An edit leaves a field it sends empty as it was, so writing a
 * line back as it stood names these to empty them.
 */
export function emptyFields(line: WeekLine): LineField[] {
  const empty: [LineField, boolean][] = [
    ['endDay', line.endDay == null],
    ['startsAt', line.startsAt == null],
    ['plannedSeconds', line.plannedSeconds == null],
    ['plannedMetres', line.plannedMetres == null],
    ['targetLoad', line.targetLoad == null],
    ['note', line.note === ''],
    ['workoutId', line.workoutId == null],
    ['priority', line.priority == null],
    ['goalSeconds', line.goalSeconds == null],
    ['seriesId', line.seriesId == null],
  ];
  return empty.filter(([, isEmpty]) => isEmpty).map(([field]) => field);
}

/** A line the athlete types: a day or none, a sport and what to do. */
export function typedDraft(
  week: string,
  day: string | null,
  sport: string,
  text: string
): LineDraft {
  return {
    week,
    day,
    sport: sport.trim(),
    text: text.trim(),
    savedWorkoutId: null,
    copiedFromActivityId: null,
    follow: null,
    kind: null,
    endDay: null,
    startsAt: null,
    plannedSeconds: null,
    plannedMetres: null,
    targetLoad: null,
    note: null,
    workoutId: null,
    priority: null,
    goalSeconds: null,
    seriesId: null,
    onlyInVeloq: null,
  };
}

/** What a batch of writes does and the writes that take it back, read off the answers. */
export type LineEdit = {
  writes: readonly Write[];
  undo: (answers: readonly unknown[]) => readonly Write[];
};

const changeOf = (answers: readonly unknown[]): Change | undefined =>
  answers[0] as Change | undefined;

/** Adds a line at the end of its week; its undo removes the line the engine made. */
export function addLine(draft: LineDraft): LineEdit {
  return {
    writes: [{ method: 'calendar.weekAdd', params: { draft } }],
    undo: (answers) =>
      (changeOf(answers)?.after ?? []).map((line) => ({
        method: 'calendar.weekRemove' as const,
        params: { id: line.id },
      })),
  };
}

/** Writes a line again; its undo writes it as it stood. */
export function editLine(line: WeekLine, changes: Partial<LineDraft>): LineEdit {
  return {
    writes: [
      {
        method: 'calendar.weekEdit',
        params: { id: line.id, draft: draftOf(line, changes), clear: [] },
      },
    ],
    undo: (answers) =>
      (changeOf(answers)?.before ?? []).map((before) => ({
        method: 'calendar.weekEdit' as const,
        params: { id: before.id, draft: draftOf(before), clear: emptyFields(before) },
      })),
  };
}

/** Puts a line on a day of its week, or on none. */
export const placeLine = (line: WeekLine, day: string | null): LineEdit => editLine(line, { day });

/**
 * Moves a dated line by `days`, and with `withLater` the dated lines after it. Its undo writes
 * back each line the engine answered in `before`, and names no other: a second move would also
 * carry a line that was never moved.
 */
export function moveLine(line: WeekLine, days: number, withLater: boolean): LineEdit {
  return {
    writes: [{ method: 'calendar.weekMove', params: { id: line.id, days, withLater } }],
    undo: (answers) =>
      (changeOf(answers)?.before ?? []).map((before) => ({
        method: 'calendar.weekEdit' as const,
        params: { id: before.id, draft: draftOf(before), clear: emptyFields(before) },
      })),
  };
}

/** Takes a line off its week. Asked for only after the athlete confirms. */
export function removeLine(line: WeekLine): Write {
  return { method: 'calendar.weekRemove', params: { id: line.id } };
}

/** Adds the lines a fill offered; its undo removes the lines the engine made. */
export function acceptFill(week: string, drafts: readonly LineDraft[]): LineEdit {
  return {
    writes: [{ method: 'calendar.weekFillAccept', params: { week, drafts: [...drafts] } }],
    undo: (answers) =>
      (changeOf(answers)?.after ?? []).map((line) => ({
        method: 'calendar.weekRemove' as const,
        params: { id: line.id },
      })),
  };
}
