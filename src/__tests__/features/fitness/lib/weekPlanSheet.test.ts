import {
  FfiWeekPlanField,
  FfiWeekPlanKind,
  FfiWeekPlanPriority,
  type FfiWeekPlanFill,
  type FfiWeekPlanLine,
} from 'veloqrs';

import {
  fillCommand,
  lineForm,
  moveSeriesCommand,
  saveCommands,
  savedWeek,
  type LineForm,
} from '@/features/fitness/lib/weekPlanSheet';

const MONDAY = '2026-12-21';
const NEXT_MONDAY = '2026-12-28';
const TODAY = '2026-12-22';

function line(over: Record<string, unknown> = {}): FfiWeekPlanLine {
  return {
    id: 'l1',
    activityIds: [] as string[],
    week: MONDAY,
    day: '2026-12-22',
    sport: 'Ride',
    text: 'Tempo',
    kind: FfiWeekPlanKind.Session,
    note: '',
    steps: [],
    follow: false,
    lines: [],
    bar: [],
    onlyInVeloq: false,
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
    workoutId: null,
    day: '2026-12-22',
    follow: null,
    seconds: null,
    metres: null,
    startsAt: '',
    note: '',
    race: false,
    priority: FfiWeekPlanPriority.A,
    goalSeconds: null,
    ...over,
  };
}

describe('savedWeek', () => {
  it('saves to the week of its day, and to the week the sheet opened on for no day', () => {
    expect(savedWeek(MONDAY, { day: '2026-12-30' })).toBe(NEXT_MONDAY);
    expect(savedWeek(MONDAY, { day: '2026-12-27' })).toBe(MONDAY);
    expect(savedWeek(MONDAY, { day: null })).toBe(MONDAY);
  });
});

describe('lineForm', () => {
  it('opens an added line empty, on no day, or on the day tapped', () => {
    expect(lineForm(MONDAY, null)).toEqual(form({ text: '', sport: 'Ride', day: null }));
    expect(lineForm(MONDAY, null, '2026-12-24')).toEqual(form({ text: '', day: '2026-12-24' }));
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
        inner: { draft: { week: MONDAY, day: '2026-12-22', sport: 'Run', text: 'Long run' } },
      },
    ]);
  });

  it('adds a line on a day of next week to that week, and any day leaves the day off', () => {
    const [next] = saveCommands(MONDAY, null, form({ day: '2026-12-30' }));
    expect(next).toMatchObject({ inner: { draft: { week: NEXT_MONDAY, day: '2026-12-30' } } });
    const [any] = saveCommands(MONDAY, null, form({ day: null }));
    expect(any).toMatchObject({ inner: { draft: { week: MONDAY } } });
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
      form({
        sport: 'WeightTraining',
        text: 'Upper body',
        savedWorkoutId: 'w1',
        workoutId: 'own-1',
      })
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
          copiedFromActivityId: 'a9',
        },
        clear: [],
      },
    });
  });

  it('carries a changed day in the edit, into the week that day falls in', () => {
    const [sameWeek] = saveCommands(MONDAY, line(), form({ day: '2026-12-25' }));
    expect(sameWeek).toMatchObject({
      tag: 'Edit',
      inner: { draft: { week: MONDAY, day: '2026-12-25' } },
    });
    const [nextWeek] = saveCommands(MONDAY, line(), form({ day: '2026-12-29' }));
    expect(nextWeek).toMatchObject({ inner: { draft: { week: NEXT_MONDAY, day: '2026-12-29' } } });
  });

  it('edits this and the later entries of the series as one EditSeries', () => {
    const [edit] = saveCommands(MONDAY, line(), form({ text: 'Tempo 2' }), TODAY);
    expect(edit).toMatchObject({
      tag: 'EditSeries',
      inner: { id: 'l1', draft: { text: 'Tempo 2' }, today: TODAY },
    });
  });
});

describe('moveSeriesCommand', () => {
  it('moves this and every later entry by the days between, as one MoveSeries', () => {
    expect(moveSeriesCommand(line(), MONDAY, '2026-12-25', TODAY)).toEqual({
      tag: 'MoveSeries',
      inner: { id: 'l1', days: 3, today: TODAY },
    });
    expect(moveSeriesCommand(line(), MONDAY, '2026-12-21', TODAY)).toMatchObject({
      inner: { days: -1 },
    });
  });

  it('moves an entry on no day by whole weeks, and has no any day for an entry on a day', () => {
    expect(moveSeriesCommand(line({ day: undefined }), NEXT_MONDAY, null, TODAY)).toMatchObject({
      inner: { days: 7 },
    });
    expect(moveSeriesCommand(line(), NEXT_MONDAY, null, TODAY)).toBeNull();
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
