import { FfiWeekPlanField, type FfiWeekPlanFill, type FfiWeekPlanLine } from 'veloqrs';

import {
  dayOffsetOf,
  fillCommand,
  lineForm,
  saveCommands,
  type LineForm,
} from '@/features/fitness/lib/weekPlanSheet';

const MONDAY = '2026-12-21';

function line(over: Record<string, unknown> = {}): FfiWeekPlanLine {
  return {
    id: 'l1',
    activityIds: [] as string[],
    week: MONDAY,
    day: '2026-12-22',
    sport: 'Ride',
    text: 'Tempo',
    position: 0,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  } as FfiWeekPlanLine;
}

function form(over: Partial<LineForm> = {}): LineForm {
  return {
    text: 'Tempo',
    sport: 'Ride',
    savedWorkoutId: null,
    dayOffset: 1,
    nextWeek: false,
    withLater: false,
    follow: null,
    ...over,
  };
}

describe('dayOffsetOf', () => {
  it('counts days from the Monday and is null for no day', () => {
    expect(dayOffsetOf(MONDAY, '2026-12-27')).toBe(6);
    expect(dayOffsetOf(MONDAY, MONDAY)).toBe(0);
    expect(dayOffsetOf(MONDAY, undefined)).toBeNull();
  });
});

describe('lineForm', () => {
  it('opens an added line empty, on no day', () => {
    expect(lineForm(MONDAY, null)).toEqual(form({ text: '', sport: 'Ride', dayOffset: null }));
  });

  it('opens a line on what it holds', () => {
    expect(lineForm(MONDAY, line({ savedWorkoutId: 'w1' }))).toEqual(
      form({ savedWorkoutId: 'w1' })
    );
  });
});

describe('saveCommands', () => {
  it('writes only the switch when it is the one change, and nothing while it is left', () => {
    const same = form({ text: 'Tempo' });
    expect(saveCommands(MONDAY, line(), same)).toEqual([]);
    const [edit] = saveCommands(MONDAY, line(), { ...same, follow: true });
    expect(edit).toMatchObject({ tag: 'Edit', inner: { draft: { follow: true } } });
  });

  it('adds a line with its text trimmed, on its day', () => {
    const commands = saveCommands(MONDAY, null, form({ text: '  Long run ', sport: 'Run' }));
    expect(commands).toEqual([
      {
        tag: 'Add',
        inner: {
          draft: {
            week: MONDAY,
            day: '2026-12-22',
            sport: 'Run',
            text: 'Long run',
            savedWorkoutId: undefined,
            copiedFromActivityId: undefined,
          },
        },
      },
    ]);
  });

  it('adds a line to next week on the same weekday, and any day leaves the day off', () => {
    const [next] = saveCommands(MONDAY, null, form({ nextWeek: true, dayOffset: 2 }));
    expect(next).toMatchObject({ inner: { draft: { week: '2026-12-28', day: '2026-12-30' } } });
    const [any] = saveCommands(MONDAY, null, form({ dayOffset: null, nextWeek: true }));
    expect(any).toMatchObject({ inner: { draft: { week: '2026-12-28' } } });
    expect((any as { inner: { draft: object } }).inner.draft).not.toHaveProperty('day');
  });

  it('writes nothing for a line with no text and no saved workout', () => {
    expect(saveCommands(MONDAY, null, form({ text: '   ' }))).toEqual([]);
    expect(saveCommands(MONDAY, null, form({ text: '', savedWorkoutId: 'w1' }))).toHaveLength(1);
  });

  it('takes the workout off a line with an explicit clear, since no id keeps it', () => {
    const held = line({ sport: 'WeightTraining', savedWorkoutId: 'w1', workoutId: 'own-1' });
    const [edit] = saveCommands(
      MONDAY,
      held,
      form({ sport: 'WeightTraining', text: 'Upper body', savedWorkoutId: null })
    );
    expect(edit).toMatchObject({ tag: 'Edit', inner: { clear: [FfiWeekPlanField.WorkoutId] } });
    const [kept] = saveCommands(
      MONDAY,
      held,
      form({ sport: 'WeightTraining', text: 'Upper body', savedWorkoutId: 'w1' })
    );
    expect(kept).toMatchObject({ tag: 'Edit', inner: { clear: [] } });
  });

  it('writes nothing for an edit that changed nothing', () => {
    expect(saveCommands(MONDAY, line(), form())).toEqual([]);
  });

  it('edits a changed line by id, keeping what the draft does not change', () => {
    const [edit] = saveCommands(
      MONDAY,
      line({ copiedFromActivityId: 'a9' }),
      form({ text: 'Tempo 3 x 10' })
    );
    expect(edit).toEqual({
      tag: 'Edit',
      inner: {
        id: 'l1',
        draft: {
          week: MONDAY,
          day: '2026-12-22',
          sport: 'Ride',
          text: 'Tempo 3 x 10',
          savedWorkoutId: undefined,
          copiedFromActivityId: 'a9',
        },
        clear: [],
      },
    });
  });

  it('moves this and everything after by the days between, as one Move', () => {
    const commands = saveCommands(MONDAY, line(), form({ dayOffset: 4, withLater: true }));
    expect(commands).toEqual([{ tag: 'Move', inner: { id: 'l1', days: 3, withLater: true } }]);
  });

  it('edits first and then moves when both the text and the day changed with later lines', () => {
    const commands = saveCommands(
      MONDAY,
      line(),
      form({ text: 'Tempo 2', dayOffset: 0, withLater: true })
    );
    expect(commands.map((c) => (c as { tag: string }).tag)).toEqual(['Edit', 'Move']);
    expect(commands[1]).toMatchObject({ inner: { days: -1, withLater: true } });
    expect(commands[0]).toMatchObject({ inner: { draft: { day: '2026-12-22' } } });
  });

  it('ignores withLater for a line on no day or an unchanged day', () => {
    expect(saveCommands(MONDAY, line(), form({ withLater: true }))).toEqual([]);
  });
});

describe('fillCommand', () => {
  const fill = {
    fromWeek: '2026-12-14',
    fromEnd: '2026-12-20',
    fromActivities: false,
    weeks: [],
    lines: [
      { week: MONDAY, day: '2026-12-21', sport: 'Run', text: 'A' },
      { week: MONDAY, day: '2026-12-23', sport: 'Run', text: 'B' },
      { week: MONDAY, day: undefined, sport: 'Ride', text: 'C' },
    ],
  } as FfiWeekPlanFill;

  it('adds the kept lines in order with one Fill', () => {
    expect(fillCommand(fill, new Set([1]))).toEqual({
      tag: 'Fill',
      inner: { week: MONDAY, drafts: [fill.lines[0], fill.lines[2]] },
    });
  });

  it('writes nothing when every line is dropped or there is none', () => {
    expect(fillCommand(fill, new Set([0, 1, 2]))).toBeNull();
    expect(fillCommand({ ...fill, lines: [] }, new Set())).toBeNull();
  });
});
