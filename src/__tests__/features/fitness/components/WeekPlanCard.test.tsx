import { act, fireEvent, render, renderHook } from '@testing-library/react-native';
import {
  FfiPairOrigin,
  FfiPlanOwner,
  fitness,
  strength,
  type FfiWeekPlanActivity,
  type FfiWeekPlanEntry,
  type FfiWeekPlanLine,
} from 'veloqrs';
import { WeekPlanCard } from '@/features/fitness/components/sections/WeekPlanCard';
import { useWeekPlanActions } from '@/features/fitness/hooks/useWeekPlanActions';
import * as Notice from '@/shared/ui/Notice';

const mockOpen = jest.fn();
jest.mock('@/shared/app/sheetRequest', () => ({
  ...jest.requireActual('@/shared/app/sheetRequest'),
  useSheetOpener: () => mockOpen,
}));

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

const TUESDAY = '2026-12-22';
const MONDAY = '2026-12-21';

function line(over: Record<string, unknown>): FfiWeekPlanLine {
  return {
    id: 'l1',
    activityIds: [] as string[],
    week: MONDAY,
    day: TUESDAY,
    sport: 'WeightTraining',
    text: 'Upper B',
    position: 0,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  } as FfiWeekPlanLine;
}

const WEEK_DAYS = [
  MONDAY,
  TUESDAY,
  '2026-12-23',
  '2026-12-24',
  '2026-12-25',
  '2026-12-26',
  '2026-12-27',
];

function sourceEntry(over: Partial<FfiWeekPlanEntry>): FfiWeekPlanEntry {
  return {
    key: '77',
    owner: 0,
    editable: false,
    sport: 'Ride',
    name: 'Threshold 4 x 8',
    activities: [],
    ...over,
  } as FfiWeekPlanEntry;
}

const easySpin = { id: 'a1', name: 'Easy spin', movingTime: 1800 } as FfiWeekPlanActivity;

/** What the engine answers for the week: lines and source entries by day, then loose activities. */
function showWeek(opts: {
  lines?: FfiWeekPlanLine[];
  source?: Record<string, FfiWeekPlanEntry[]>;
  recorded?: Record<string, FfiWeekPlanActivity>;
  other?: Record<string, FfiWeekPlanActivity[]>;
}) {
  const slot = (day: string | null) => ({
    day: day ?? undefined,
    entries: [
      ...(day ? (opts.source?.[day] ?? []) : []),
      ...(opts.lines ?? [])
        .filter((l) => (l.day ?? null) === day)
        .map((l) => ({
          key: l.id,
          owner: 1,
          editable: true,
          sport: l.sport,
          name: l.text,
          line: l,
          activities: l.activityIds.flatMap((id) => opts.recorded?.[id] ?? []),
        })),
    ],
    otherActivities: day ? (opts.other?.[day] ?? []) : [],
  });
  jest
    .mocked(fitness.getWeekPlanScreen)
    .mockReturnValue({ week: MONDAY, slots: [null, ...WEEK_DAYS].map(slot) } as never);
}

describe('WeekPlanCard', () => {
  beforeEach(() => {
    jest.mocked(fitness.getWeekPlanScreen).mockReset().mockReturnValue(null);
    jest.mocked(fitness.changeWeekPlanAll).mockReset();
    jest
      .mocked(fitness.undoWeekPlan)
      .mockReset()
      // An undo that sent nothing again, so it raises no notice of its own.
      .mockImplementation((change) => ({ ...change, resent: false }));
    jest.mocked(fitness.weekPlanFill).mockReset();
    jest
      .mocked(strength.getStrengthStartData)
      .mockReset()
      .mockReturnValue({ workouts: [] } as never);
    mockOpen.mockReset();
  });

  afterEach(() => {
    // A spy left in place keeps the calls of every earlier case.
    jest.spyOn(Notice, 'showNotice').mockRestore();
  });

  it('draws no row for an unrelated finished activity, and no state on a line', () => {
    showWeek({ lines: [line({ day: MONDAY })], other: { [MONDAY]: [easySpin] } });

    const { getByText, queryByText, queryByTestId } = render(<WeekPlanCard today={TUESDAY} />);

    expect(getByText('Upper B')).toBeTruthy();
    expect(queryByText('Easy spin')).toBeNull();
    expect(queryByTestId('week-plan-activity-a1')).toBeNull();
    expect(queryByTestId('week-plan-state-l1')).toBeNull();
  });

  it('draws the same eight rows for an empty week and a filled one, Any day last', () => {
    const empty = render(<WeekPlanCard today={TUESDAY} />);
    for (const d of [...WEEK_DAYS, 'any']) {
      expect(empty.getByTestId(`week-plan-row-${d}`)).toBeTruthy();
    }
    empty.unmount();

    showWeek({
      lines: [line({ day: TUESDAY }), line({ id: 'u1', day: undefined, text: 'Long walk' })],
    });
    const filled = render(<WeekPlanCard today={TUESDAY} />);
    expect(filled.getByTestId('week-plan-open-l1')).toBeTruthy();
    expect(filled.getByTestId('week-plan-open-u1')).toBeTruthy();
    for (const d of WEEK_DAYS.filter((x) => x !== TUESDAY)) {
      expect(filled.getByTestId(`week-plan-row-${d}`)).toBeTruthy();
    }
  });

  it('draws the first entry of a day with a +1 for the second, on one line', () => {
    showWeek({
      lines: [line({ id: 'a', text: 'First' }), line({ id: 'b', text: 'Second', position: 1 })],
    });
    const { getByText, queryByText } = render(<WeekPlanCard today={TUESDAY} />);
    expect(getByText('First').props.numberOfLines).toBe(1);
    expect(getByText('+1')).toBeTruthy();
    expect(queryByText('Second')).toBeNull();
  });

  it('shows the next week, with a line saved to it, from the next arrow', () => {
    const NEXT = '2026-12-28';
    jest.mocked(fitness.getWeekPlanScreen).mockImplementation(
      (week: string) =>
        ({
          week,
          slots: [
            {
              day: NEXT,
              entries:
                week === NEXT
                  ? [
                      {
                        key: 'n',
                        owner: 1,
                        editable: true,
                        sport: 'Run',
                        name: 'Next long run',
                        line: line({ id: 'n', day: NEXT, week: NEXT, text: 'Next long run' }),
                        activities: [],
                      },
                    ]
                  : [],
              otherActivities: [],
            },
          ],
        }) as never
    );
    const { getByTestId, queryByText, getByText } = render(<WeekPlanCard today={TUESDAY} />);
    expect(queryByText('Next long run')).toBeNull();
    fireEvent.press(getByTestId('week-plan-next'));
    expect(fitness.getWeekPlanScreen).toHaveBeenLastCalledWith(NEXT);
    expect(getByText('Next long run')).toBeTruthy();
    fireEvent.press(getByTestId('week-plan-previous'));
    expect(fitness.getWeekPlanScreen).toHaveBeenLastCalledWith(MONDAY);
  });

  it('opens Add on the day of an empty row, labelled with that day', async () => {
    mockOpen.mockResolvedValue({ kind: 'cancelled' });
    const { getByTestId } = render(<WeekPlanCard today={TUESDAY} />);
    const row = getByTestId('week-plan-row-2026-12-23');
    expect(row.props.accessibilityLabel).toMatch(/weekPlan\.addTo/);
    await act(async () => fireEvent.press(row));
    expect(mockOpen).toHaveBeenCalledWith(
      'sheets/plan-line',
      expect.objectContaining({ week: MONDAY, line: null, day: '2026-12-23' })
    );
  });

  it('shows the moving time of the activity recorded from a line on that line row', () => {
    showWeek({
      lines: [line({ day: MONDAY, activityIds: ['a1'] })],
      recorded: { a1: easySpin },
    });

    const { getByTestId, queryByTestId, getByText } = render(<WeekPlanCard today={TUESDAY} />);

    expect(getByTestId('week-plan-open-l1')).toBeTruthy();
    expect(getByTestId('week-plan-recorded-a1')).toBeTruthy();
    expect(getByText('30:00')).toBeTruthy();
    expect(queryByTestId('week-plan-activity-a1')).toBeNull();
  });

  it('prints the source event and the own line of one day, and pressing them opens the day and writes nothing', async () => {
    showWeek({ lines: [line({ day: TUESDAY })], source: { [TUESDAY]: [sourceEntry({})] } });
    mockOpen.mockResolvedValue({ kind: 'cancelled' });

    const { getByText, getByTestId } = render(<WeekPlanCard today={TUESDAY} />);

    expect(getByText('Threshold 4 x 8')).toBeTruthy();
    expect(getByText('+1')).toBeTruthy();
    expect(getByTestId('week-plan-source-77')).toBeTruthy();
    await act(async () => fireEvent.press(getByTestId('week-plan-source-77')));
    expect(mockOpen).toHaveBeenCalledWith(
      'sheets/plan-day',
      expect.objectContaining({ week: MONDAY, day: TUESDAY })
    );
    expect(fitness.changeWeekPlanAll).not.toHaveBeenCalled();
  });

  it('opens the line sheet from Add and writes what it answers', async () => {
    const added = {
      tag: 'Add',
      inner: { draft: { week: MONDAY, sport: 'Run', text: 'Long run' } },
    };
    mockOpen.mockResolvedValue({ kind: 'selected', value: [added] });
    const change = {
      before: [],
      after: [line({ id: 'n1' })],
      pairsBefore: [],
      pairsAfter: [],
      standInsBefore: [],
      standInsAfter: [],
      sameBefore: [],
      sameAfter: [],
      placesBefore: [],
      placesAfter: [],
      resent: false,
    };
    jest.mocked(fitness.changeWeekPlanAll).mockReturnValue(change);
    const raised = jest.spyOn(Notice, 'showNotice').mockReturnValue(1);

    const { getByTestId } = render(<WeekPlanCard today={TUESDAY} />);
    await act(async () => fireEvent.press(getByTestId('week-plan-row-any')));

    expect(mockOpen).toHaveBeenCalledWith(
      'sheets/plan-line',
      expect.objectContaining({ week: MONDAY, line: null })
    );
    expect(fitness.changeWeekPlanAll).toHaveBeenCalledWith([added]);
    act(() => raised.mock.calls.at(-1)![0].action!.onPress());
    // Undo hands the engine the change it answered, which takes the added line off again.
    expect(fitness.undoWeekPlan).toHaveBeenCalledWith(change);
  });

  it('removes a line from its sheet and Undo restores it with the ride that answered it', async () => {
    const before = [line({ activityIds: ['a1'] })];
    const pairs = [
      {
        activityId: 'a1',
        owner: FfiPlanOwner.Athlete,
        entry: 'l1',
        origin: FfiPairOrigin.Recording,
        decidedAt: 5,
      },
    ];
    showWeek({ lines: before, recorded: { a1: easySpin } });
    // The row opens its day, whose Edit opens the line sheet, which answers the Remove.
    mockOpen.mockImplementation(async (sheet: string) =>
      sheet === 'sheets/plan-day'
        ? { kind: 'selected', value: { kind: 'edit', line: before[0] } }
        : { kind: 'selected', value: [{ tag: 'Remove', inner: { id: 'l1' } }] }
    );
    const change = {
      before,
      after: [],
      pairsBefore: pairs,
      pairsAfter: [],
      standInsBefore: [],
      standInsAfter: [],
      sameBefore: [],
      sameAfter: [],
      placesBefore: [],
      placesAfter: [],
      resent: false,
    };
    jest.mocked(fitness.changeWeekPlanAll).mockReturnValue(change);
    const raised = jest.spyOn(Notice, 'showNotice').mockReturnValue(1);

    const { getByTestId } = render(<WeekPlanCard today={TUESDAY} />);
    await act(async () => fireEvent.press(getByTestId('week-plan-open-l1')));

    expect(mockOpen).toHaveBeenCalledWith(
      'sheets/plan-line',
      expect.objectContaining({ line: before[0] })
    );
    expect(fitness.changeWeekPlanAll).toHaveBeenCalledWith([
      { tag: 'Remove', inner: { id: 'l1' } },
    ]);
    act(() => raised.mock.calls.at(-1)![0].action!.onPress());
    // The change carries the line and the ride it was paired with, so one undo restores both.
    expect(fitness.undoWeekPlan).toHaveBeenCalledWith(
      expect.objectContaining({ before, pairsBefore: pairs })
    );
  });

  it('writes nothing when the sheet is cancelled', async () => {
    mockOpen.mockResolvedValue({ kind: 'cancelled' });
    const { getByTestId } = render(<WeekPlanCard today={TUESDAY} />);
    await act(async () => fireEvent.press(getByTestId('week-plan-row-any')));
    expect(fitness.changeWeekPlanAll).not.toHaveBeenCalled();
  });

  it('names a line with no text by its translated sport', () => {
    showWeek({ lines: [line({ text: '', day: TUESDAY })] });
    const { getAllByText } = render(<WeekPlanCard today={TUESDAY} />);
    expect(getAllByText(/activityTypes\.WeightTraining/).length).toBeGreaterThan(0);
  });

  it('draws the activity recorded from an any-day line under that line', () => {
    showWeek({
      lines: [line({ day: undefined, text: 'Easy run', activityIds: ['a1'] })],
      recorded: { a1: easySpin },
    });
    const { getByTestId } = render(<WeekPlanCard today={TUESDAY} />);
    expect(getByTestId('week-plan-recorded-a1')).toBeTruthy();
  });

  it('shows a notice and throws nothing when the engine refuses an arrow press', async () => {
    mockOpen.mockResolvedValue({
      kind: 'selected',
      value: [{ tag: 'Add', inner: { draft: {} } }],
    });
    jest.mocked(fitness.changeWeekPlanAll).mockImplementation(() => {
      throw new Error('the week is full');
    });
    const raised = jest.spyOn(Notice, 'showNotice').mockReturnValue(1);
    const { getByTestId } = render(<WeekPlanCard today={TUESDAY} />);
    await act(async () => fireEvent.press(getByTestId('week-plan-row-any')));
    expect(raised.mock.calls[0]![0].message).toMatch(/weekPlan\.notSaved/);
  });

  it('says the week is full, without engine text, when the engine refuses a move into a full week', async () => {
    mockOpen.mockResolvedValue({
      kind: 'selected',
      value: [{ tag: 'Add', inner: { draft: {} } }],
    });
    jest.mocked(fitness.changeWeekPlanAll).mockImplementation(() => {
      throw Object.assign(new Error('VeloqError.WeekPlanFull'), { tag: 'WeekPlanFull' });
    });
    const raised = jest.spyOn(Notice, 'showNotice').mockReturnValue(1);
    const { getByTestId } = render(<WeekPlanCard today={TUESDAY} />);
    await act(async () => fireEvent.press(getByTestId('week-plan-row-any')));
    const message = raised.mock.calls[0]![0].message;
    expect(message).toMatch(/weekPlan\.weekFull/);
    expect(message).not.toMatch(/VeloqError|notSaved/);
  });

  it('keeps the generic line, with no engine text, for any other refusal', async () => {
    mockOpen.mockResolvedValue({
      kind: 'selected',
      value: [{ tag: 'Add', inner: { draft: {} } }],
    });
    jest.mocked(fitness.changeWeekPlanAll).mockImplementation(() => {
      throw Object.assign(new Error('VeloqError.Refused'), { tag: 'Refused' });
    });
    const raised = jest.spyOn(Notice, 'showNotice').mockReturnValue(1);
    const { getByTestId } = render(<WeekPlanCard today={TUESDAY} />);
    await act(async () => fireEvent.press(getByTestId('week-plan-row-any')));
    const message = raised.mock.calls[0]![0].message;
    expect(message).toMatch(/weekPlan\.notSaved/);
    expect(message).not.toMatch(/VeloqError|Refused/);
  });

  it('shows a notice when a sheet answer is refused on save', async () => {
    mockOpen.mockResolvedValue({
      kind: 'selected',
      value: [{ tag: 'Add', inner: { draft: {} } }],
    });
    jest.mocked(fitness.changeWeekPlanAll).mockImplementation(() => {
      throw new Error('a line needs a sport');
    });
    const raised = jest.spyOn(Notice, 'showNotice').mockReturnValue(1);
    const { getByTestId } = render(<WeekPlanCard today={TUESDAY} />);
    await act(async () => fireEvent.press(getByTestId('week-plan-row-any')));
    expect(raised.mock.calls[0]![0].message).toMatch(/weekPlan\.notSaved/);
  });
});

describe('copying a week into the plan', () => {
  const renderActions = () =>
    renderHook(() => useWeekPlanActions({ monday: MONDAY, today: TUESDAY, refresh: jest.fn() }));

  beforeEach(() => {
    jest.mocked(fitness.changeWeekPlanAll).mockReset();
    jest.mocked(fitness.weekPlanFill).mockReset();
    mockOpen.mockReset();
  });

  afterEach(() => {
    jest.spyOn(Notice, 'showNotice').mockRestore();
  });

  it('previews the fill from the week before and writes the Fill it answers', async () => {
    const fill = {
      fromWeek: '2026-12-14',
      fromEnd: '2026-12-20',
      fromActivities: false,
      weeks: [],
      lines: [],
    };
    jest.mocked(fitness.weekPlanFill).mockReturnValue(fill as never);
    const command = { tag: 'Fill', inner: { week: MONDAY, drafts: [] } };
    mockOpen.mockResolvedValue({ kind: 'selected', value: command });
    jest.mocked(fitness.changeWeekPlanAll).mockReturnValue({
      before: [],
      after: [],
      pairsBefore: [],
      pairsAfter: [],
      standInsBefore: [],
      standInsAfter: [],
      sameBefore: [],
      sameAfter: [],
      placesBefore: [],
      placesAfter: [],
      resent: false,
    });
    jest.spyOn(Notice, 'showNotice').mockReturnValue(1);

    const { result } = await renderActions();
    await act(() => result.current.openCopy());

    expect(fitness.weekPlanFill).toHaveBeenCalledWith(MONDAY, '2026-12-14');
    expect(mockOpen).toHaveBeenCalledWith('sheets/plan-fill', {
      week: MONDAY,
      thisWeek: MONDAY,
      fill,
    });
    expect(fitness.changeWeekPlanAll).toHaveBeenCalledWith([command]);
  });

  it('opens no fill sheet when the engine has no preview', async () => {
    jest.mocked(fitness.weekPlanFill).mockReturnValue(undefined);
    const { result } = await renderActions();
    await act(() => result.current.openCopy());
    expect(mockOpen).not.toHaveBeenCalled();
  });
});
