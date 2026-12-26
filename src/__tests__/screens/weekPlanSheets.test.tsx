/**
 * Scenario: the week plan card adds, edits and fills lines through three sheets.
 * Expected behaviour: a fill with every line dropped cannot be confirmed, a line's Remove hands
 * back a Remove command, and a saved line hands back the command that writes it. The day sheet
 * shows planned above done, offers only what the engine allows, starts any unanswered entry of
 * this week and keeps Add.
 */

import React from 'react';
import { ScrollView } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fitness,
  FfiBesideFigureKind,
  FfiBesideKind,
  FfiPlanOwner,
  FfiPlannedCategory,
  FfiWeekPlanKind,
  type FfiWeekPlanEntry,
  type FfiWeekPlanFill,
  type FfiWeekPlanLine,
  type FfiWeekPlanStep,
} from 'veloqrs';

import PlanDaySheet from '@/app/sheets/plan-day';
import PlanFillSheet from '@/app/sheets/plan-fill';
import PlanLineSheet from '@/app/sheets/plan-line';
import { SCREEN_SHEETS, sheetFrame } from '@/shared/app/screenHeaders';
import { navigateTo } from '@/shared/app/navigation';
import { readPlannedWorkout } from '@/features/recording/lib/plannedWorkout';
import { formatShortDateWithWeekday } from '@/shared/format/format';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

const mockResolve = jest.fn();
const mockOpenSheet = jest.fn();
let mockInput: unknown;
jest.mock('@/shared/app/sheetRequest', () => ({
  ...jest.requireActual('@/shared/app/sheetRequest'),
  useSheetRequest: () => ({ input: mockInput, missing: false, resolve: mockResolve }),
  useSheetOpener: () => mockOpenSheet,
}));
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  goBack: jest.fn(),
  navigateTo: jest.fn(),
}));

const MONDAY = '2026-12-21';

const line = {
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
} as FfiWeekPlanLine;

const fill = {
  fromWeek: '2026-12-14',
  fromEnd: '2026-12-20',
  fromActivities: false,
  weeks: [],
  lines: [
    { week: MONDAY, day: '2026-12-21', sport: 'Run', text: 'Easy run' },
    { week: MONDAY, day: '2026-12-23', sport: 'Ride', text: 'Hills' },
  ],
} as FfiWeekPlanFill;

beforeEach(() => {
  mockResolve.mockReset();
  mockOpenSheet.mockReset().mockResolvedValue({ kind: 'cancelled' });
});

/** The line sheet reads the athlete through the app's query client, as it does under the root. */
let queries: QueryClient;
beforeEach(() => {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => queries.clear());
const withQueries = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queries}>{children}</QueryClientProvider>
);

describe('plan fill sheet', () => {
  beforeEach(() => {
    mockInput = { week: MONDAY, fill };
  });

  it('adds the kept lines with one Fill and names the dates they came from', () => {
    const { getByTestId, getByText } = render(<PlanFillSheet />);
    expect(getByText(/weekPlan\.fillFrom/)).toBeTruthy();
    fireEvent.press(getByTestId('plan-fill-line-1'));
    fireEvent.press(getByTestId('plan-fill-confirm'));
    expect(mockResolve).toHaveBeenCalledWith({
      tag: 'Fill',
      inner: { week: MONDAY, drafts: [fill.lines[0]] },
    });
  });

  it('cannot be confirmed once every line is dropped', () => {
    const { getByTestId } = render(<PlanFillSheet />);
    fireEvent.press(getByTestId('plan-fill-line-0'));
    fireEvent.press(getByTestId('plan-fill-line-1'));
    fireEvent.press(getByTestId('plan-fill-confirm'));
    expect(mockResolve).not.toHaveBeenCalled();
  });
});

describe('plan line sheet', () => {
  it('removes the line it was opened on', () => {
    mockInput = { week: MONDAY, line, workouts: [] };
    const { getByTestId } = render(<PlanLineSheet />, { wrapper: withQueries });
    fireEvent.press(getByTestId('plan-line-remove'));
    expect(mockResolve).toHaveBeenCalledWith([{ tag: 'Remove', inner: { id: 'l1' } }]);
  });

  it('has no Remove for a line being added', () => {
    mockInput = { week: MONDAY, line: null, workouts: [] };
    const { queryByTestId } = render(<PlanLineSheet />, { wrapper: withQueries });
    expect(queryByTestId('plan-line-remove')).toBeNull();
  });

  it('hands back an Edit of the changed text', () => {
    mockInput = { week: MONDAY, line, workouts: [] };
    const { getByTestId } = render(<PlanLineSheet />, { wrapper: withQueries });
    fireEvent.changeText(getByTestId('plan-line-text'), 'Tempo 3 x 10');
    fireEvent.press(getByTestId('plan-line-save'));
    expect(mockResolve).toHaveBeenCalledWith([
      expect.objectContaining({ tag: 'Edit', inner: expect.objectContaining({ id: 'l1' }) }),
    ]);
  });

  describe('reading and the Follow these steps switch', () => {
    const work = { rest: false, seconds: 480, text: 'hard' } as FfiWeekPlanStep;
    const rest = { rest: true, seconds: 120, text: 'easy' } as FfiWeekPlanStep;
    const reading = Array.from({ length: 4 }, () => [work, rest]).flat();

    beforeEach(() => {
      jest
        .mocked(fitness.readWeekPlanSteps)
        .mockReset()
        .mockImplementation((_sport, text) => (text.includes('4x8min') ? reading : []));
    });

    it('shows eight steps and the switch off for a typed interval line', () => {
      mockInput = { week: MONDAY, line: null, workouts: [] };
      const { getByTestId, getAllByTestId } = render(<PlanLineSheet />, { wrapper: withQueries });
      fireEvent.changeText(getByTestId('plan-line-text'), '4x8min hard, 2min easy');
      expect(fitness.readWeekPlanSteps).toHaveBeenLastCalledWith('Ride', '4x8min hard, 2min easy');
      expect(getAllByTestId(/^plan-line-step-/)).toHaveLength(8);
      expect(getByTestId('plan-line-follow').props.accessibilityState.checked).toBe(false);
    });

    it('shows neither for a line that stays text', () => {
      mockInput = { week: MONDAY, line: null, workouts: [] };
      const { getByTestId, queryByTestId, queryAllByTestId } = render(<PlanLineSheet />, {
        wrapper: withQueries,
      });
      fireEvent.changeText(getByTestId('plan-line-text'), 'Easy spin');
      expect(queryAllByTestId(/^plan-line-step-/)).toHaveLength(0);
      expect(queryByTestId('plan-line-follow')).toBeNull();
    });

    it('sends the switch as follow once turned on, and null while left', () => {
      mockInput = { week: MONDAY, line: null, workouts: [] };
      const left = render(<PlanLineSheet />, { wrapper: withQueries });
      fireEvent.changeText(left.getByTestId('plan-line-text'), '4x8min hard, 2min easy');
      fireEvent.press(left.getByTestId('plan-line-save'));
      expect(mockResolve.mock.calls[0][0][0].inner.draft.follow).toBeUndefined();
      left.unmount();

      mockResolve.mockReset();
      const on = render(<PlanLineSheet />, { wrapper: withQueries });
      fireEvent.changeText(on.getByTestId('plan-line-text'), '4x8min hard, 2min easy');
      fireEvent.press(on.getByTestId('plan-line-follow'));
      fireEvent.press(on.getByTestId('plan-line-save'));
      expect(mockResolve.mock.calls[0][0][0].inner.draft.follow).toBe(true);
    });

    it('opens an accepted line with the switch on and keeps it while untouched', () => {
      const accepted = { ...line, text: '4x8min hard, 2min easy', steps: reading, follow: true };
      mockInput = { week: MONDAY, line: accepted, workouts: [] };
      const { getByTestId } = render(<PlanLineSheet />, { wrapper: withQueries });
      expect(getByTestId('plan-line-follow').props.accessibilityState.checked).toBe(true);
      fireEvent.changeText(getByTestId('plan-line-text'), '4x8min hard, 2min easy ');
      fireEvent.changeText(getByTestId('plan-line-text'), '4x8min hard, 3min easy');
      fireEvent.press(getByTestId('plan-line-save'));
      expect(mockResolve.mock.calls[0][0][0].inner.draft.follow).toBeUndefined();
    });
  });

  it('cannot save an added line with no text', () => {
    mockInput = { week: MONDAY, line: null, workouts: [] };
    const { getByTestId } = render(<PlanLineSheet />, { wrapper: withQueries });
    fireEvent.press(getByTestId('plan-line-save'));
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('labels the days by the week the line saves to once a date of next week is picked', async () => {
    mockInput = { week: MONDAY, line: null, workouts: [] };
    mockOpenSheet.mockResolvedValue({ kind: 'selected', value: '2026-12-30' });
    const { getByTestId, queryByText } = render(<PlanLineSheet />, { wrapper: withQueries });
    const thisWed = formatShortDateWithWeekday('2026-12-23');
    const nextWed = formatShortDateWithWeekday('2026-12-30');
    expect(within(getByTestId('plan-line-day-2')).getByText(thisWed)).toBeTruthy();
    await act(async () => fireEvent.press(getByTestId('plan-line-pick-date')));
    expect(mockOpenSheet).toHaveBeenCalledWith(
      'sheets/pick-date',
      expect.objectContaining({ first: MONDAY })
    );
    expect(within(getByTestId('plan-line-day-2')).getByText(nextWed)).toBeTruthy();
    expect(queryByText(thisWed)).toBeNull();
    fireEvent.changeText(getByTestId('plan-line-text'), 'Hills');
    fireEvent.press(getByTestId('plan-line-save'));
    expect(mockResolve.mock.calls[0][0][0].inner.draft).toEqual(
      expect.objectContaining({ week: '2026-12-28', day: '2026-12-30' })
    );
  });

  it('limits the text field to the engine limit of 200 characters', () => {
    mockInput = { week: MONDAY, line: null, workouts: [] };
    const { getByTestId } = render(<PlanLineSheet />, { wrapper: withQueries });
    expect(getByTestId('plan-line-text').props.maxLength).toBe(200);
  });

  it('labels the sport buttons with the translated activity type', () => {
    mockInput = { week: MONDAY, line: null, workouts: [] };
    const { getByLabelText } = render(<PlanLineSheet />, { wrapper: withQueries });
    expect(getByLabelText(/activityTypes\.WeightTraining/)).toBeTruthy();
  });

  it('sets the sport to WeightTraining when a saved workout is picked', () => {
    mockInput = { week: MONDAY, line: null, workouts: [{ id: 'w1', name: 'Upper B' }] };
    const { getByText, getByTestId } = render(<PlanLineSheet />, { wrapper: withQueries });
    fireEvent.press(getByText('Upper B'));
    fireEvent.press(getByTestId('plan-line-save'));
    expect(mockResolve.mock.calls[0][0][0].inner.draft).toEqual(
      expect.objectContaining({ sport: 'WeightTraining', savedWorkoutId: 'w1' })
    );
  });

  it('shows the switch off once an edit changes the shape of the steps', () => {
    const work = { rest: false, seconds: 480, text: 'hard' } as FfiWeekPlanStep;
    const rest = { rest: true, seconds: 120, text: 'easy' } as FfiWeekPlanStep;
    const four = Array.from({ length: 4 }, () => [work, rest]).flat();
    const five = Array.from({ length: 5 }, () => [work, rest]).flat();
    jest
      .mocked(fitness.readWeekPlanSteps)
      .mockReset()
      .mockImplementation((_sport, text) => (text.startsWith('5x') ? five : four));
    mockInput = {
      week: MONDAY,
      line: { ...line, text: '4x8min hard, 2min easy', steps: four, follow: true },
      workouts: [],
    };
    const { getByTestId } = render(<PlanLineSheet />, { wrapper: withQueries });
    expect(getByTestId('plan-line-follow').props.accessibilityState.checked).toBe(true);
    fireEvent.changeText(getByTestId('plan-line-text'), '5x8min hard, 2min easy');
    expect(getByTestId('plan-line-follow').props.accessibilityState.checked).toBe(false);
  });
});

describe('scrolling', () => {
  it.each(['sheets/plan-line', 'sheets/plan-fill'])(
    '%s rests at bounded stops and is its own scroll root',
    (name) => {
      expect(SCREEN_SHEETS[name]).toBe('choose');
      expect(sheetFrame(name, 'ios', 0).wraps).toBe(false);
    }
  );

  it('holds all 30 fill lines and the confirm in a scroll view', () => {
    const lines = Array.from({ length: 30 }, (_, i) => ({
      week: MONDAY,
      day: null,
      sport: 'Run',
      text: `Run ${i}`,
    }));
    mockInput = { week: MONDAY, fill: { ...fill, lines } };
    const { UNSAFE_getByType, getByTestId } = render(<PlanFillSheet />);
    const scroll = within(UNSAFE_getByType(ScrollView));
    expect(scroll.getByTestId('plan-fill-line-29')).toBeTruthy();
    expect(getByTestId('plan-fill-confirm')).toBeTruthy();
  });

  it('holds the line sheet with ten saved workouts in a scroll view', () => {
    const workouts = Array.from({ length: 10 }, (_, i) => ({ id: `w${i}`, name: `Workout ${i}` }));
    mockInput = { week: MONDAY, line: null, workouts };
    const { UNSAFE_getByType, getByTestId } = render(<PlanLineSheet />, { wrapper: withQueries });
    const scroll = within(UNSAFE_getByType(ScrollView));
    expect(scroll.getByText('Workout 9')).toBeTruthy();
    expect(getByTestId('plan-line-save')).toBeTruthy();
  });
});

describe('day sheet', () => {
  const WEDNESDAY = '2026-12-23';
  const THURSDAY = '2026-12-24';

  function entry(over: Record<string, unknown>): FfiWeekPlanEntry {
    return {
      key: '77',
      owner: 0,
      editable: false,
      sport: 'Ride',
      name: 'Threshold 4 x 8',
      line: null,
      activities: [],
      bar: [],
      eventId: 77,
      ...over,
    } as unknown as FfiWeekPlanEntry;
  }
  const ride = {
    id: 'a1',
    name: 'Morning ride',
    movingTime: 3500,
    distance: 40_000,
  };

  it('shows planned above done and opens the paired activity', () => {
    mockInput = {
      week: MONDAY,
      day: THURSDAY,
      today: WEDNESDAY,
      entries: [
        entry({
          activities: [ride],
          beside: {
            showPlanned: true,
            rows: [
              {
                kind: FfiBesideKind.Time,
                category: null,
                exerciseName: null,
                label: '',
                planned: { kind: FfiBesideFigureKind.Seconds, value: 3600, sets: [] },
                done: { kind: FfiBesideFigureKind.Seconds, value: 3500, sets: [] },
              },
            ],
          },
        }),
      ],
    };
    const { getByTestId, getByText } = render(<PlanDaySheet />);
    const table = within(getByTestId('plan-day-beside-77'));
    expect(table.getByText('weekPlan.planned')).toBeTruthy();
    expect(table.getByText('weekPlan.done')).toBeTruthy();
    expect(table.getByText('plan.measureTime')).toBeTruthy();
    expect(getByText('1:00:00')).toBeTruthy();
    fireEvent.press(getByTestId('plan-day-activity-a1'));
    expect(navigateTo).toHaveBeenCalledWith({ pathname: '/activity/[id]', params: { id: 'a1' } });
  });

  it('gives a locked entry no Edit or Move and says why', () => {
    mockInput = { week: MONDAY, day: THURSDAY, today: WEDNESDAY, entries: [entry({})] };
    const { queryByTestId, getByTestId } = render(<PlanDaySheet />);
    expect(queryByTestId('plan-day-edit-77')).toBeNull();
    expect(queryByTestId('plan-day-next-77')).toBeNull();
    expect(getByTestId('plan-day-locked-77')).toBeTruthy();
    expect(getByTestId('plan-day-no-activity-77')).toBeTruthy();
  });

  it('starts a later entry of this week by its event and not one of next week', () => {
    mockInput = { week: MONDAY, day: THURSDAY, today: WEDNESDAY, entries: [entry({})] };
    const first = render(<PlanDaySheet />);
    fireEvent.press(first.getByTestId('plan-day-start-77'));
    expect(mockResolve).toHaveBeenCalledWith({
      kind: 'start',
      entry: expect.objectContaining({ eventId: 77 }),
    });
    first.unmount();

    mockInput = { week: '2026-12-28', day: '2026-12-31', today: WEDNESDAY, entries: [entry({})] };
    expect(render(<PlanDaySheet />).queryByTestId('plan-day-start-77')).toBeNull();
  });

  it('keeps Add on a day that already holds an entry', () => {
    mockInput = { week: MONDAY, day: THURSDAY, today: WEDNESDAY, entries: [entry({})] };
    const { getByTestId } = render(<PlanDaySheet />);
    fireEvent.press(getByTestId('plan-day-add'));
    expect(mockResolve).toHaveBeenCalledWith({ kind: 'add' });
  });
});

describe('a received workout of another day of this week', () => {
  afterEach(() => jest.useRealTimers());

  it('answers its steps when started on an earlier day', () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 11, 23, 9, 0, 0));
    jest.mocked(fitness.getPlannedEvents).mockImplementation((from, to) => {
      const thursday = Date.UTC(2026, 11, 24, 6) / 1000;
      return from <= thursday && thursday <= to
        ? ([
            {
              id: 77,
              name: 'Threshold',
              day: '2026-12-24',
              category: FfiPlannedCategory.Workout,
              owner: FfiPlanOwner.Source,
              lines: [{ kind: 0, text: 'hard', durationSeconds: 60, targets: [] }],
              bar: [],
            },
          ] as never)
        : [];
    });
    expect(readPlannedWorkout(77)?.lines).toHaveLength(1);
  });
});
