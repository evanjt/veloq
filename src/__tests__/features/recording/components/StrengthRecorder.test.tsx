/**
 * Scenario: recording a strength session on the phone, from the start screen to the finish.
 * Expected behaviour: the screen holds none of the session. Each tap sends one edit to the
 * engine's live session and the screen draws the session the engine answers with, so a change
 * the engine carries down a run of sets, or a group it makes, appears as the engine returned it.
 */

import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { FfiLiveStrengthSession, FfiStrengthStartData } from 'veloqrs';

import { StrengthRecorder } from '@/features/recording/components/StrengthRecorder';
import { KeyboardClearance } from '@/shared/ui/KeyboardClearance';
import { formKeyboardProps } from '@/shared/ui/ScreenScrollView';
import { colors, typography } from '@/theme';

jest.mock('@/features/recording/lib/recordingOwner', () =>
  require('@/__tests__/__shared__/recordingOwnerStandIn').recordingOwnerStandIn()
);

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useAthlete: () => ({ data: { sex: 'M' } }),
}));

jest.mock('@/shared/app/useDiscardGuard', () => ({ useDiscardGuard: jest.fn() }));

jest.mock('@/features/recording/hooks/useRecordingKeepAwake', () => ({
  useRecordingKeepAwake: jest.fn(),
}));

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${Object.values(params).join(',')}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

const mockConfirm = jest.fn();
jest.mock('@/shared/ui/dialog', () => ({
  ...jest.requireActual('@/shared/ui/dialog'),
  confirmAction: (options: unknown) => mockConfirm(options),
}));

jest.mock('@/shared/ui/ContextMenu', () => {
  const { Pressable, View } = require('react-native');
  return {
    MenuPopup: ({
      visible,
      entries,
      onDismiss,
      closeOnSelect,
      children,
    }: {
      visible: boolean;
      entries: { key: string; testID: string; onPress: () => void }[];
      onDismiss: () => void;
      closeOnSelect: boolean;
      children: React.ReactNode;
    }) => (
      <View>
        {children}
        {visible
          ? entries.map((entry) => (
              <Pressable
                key={entry.key}
                testID={entry.testID}
                onPress={() => {
                  if (closeOnSelect) onDismiss();
                  entry.onPress();
                }}
              />
            ))
          : null}
      </View>
    ),
  };
});

jest.mock('@/features/strength', () => {
  const { Pressable, Text } = require('react-native');
  return {
    ExercisePicker: ({ onPick }: { onPick: (row: unknown) => void }) => (
      <Pressable
        testID="picker-row-curl"
        onPress={() => onPick({ category: 7, name: 4, displayName: 'Curl' })}
      >
        <Text>curl</Text>
      </Pressable>
    ),
    StrengthCardBodies: () => null,
  };
});

jest.mock('@/features/recording/components/ManualEntry', () => {
  const { View } = require('react-native');
  return { ManualEntry: () => <View testID="review-form" /> };
});

jest.mock('@/features/recording/components/RpeSlider', () => ({ RpeSlider: () => null }));

const mockFinishSession = jest.fn();
const mockSavedNoticeKey = jest.fn();
jest.mock('@/features/recording/lib/strengthFinish', () => ({
  finishStrengthSession: (input: unknown) => mockFinishSession(input),
  savedNoticeKey: (outcome: unknown) => mockSavedNoticeKey(outcome),
}));

jest.mock('@/shared/app/AuthStore', () => ({
  useAuthStore: { getState: () => ({ athleteId: 'i42' }) },
}));

const mockReturnTo = jest.fn();
jest.mock('@/shared/app/navigation', () => ({
  returnTo: (path: string) => mockReturnTo(path),
  navigateTo: jest.fn(),
}));

const mockOpenSheet = jest.fn();
jest.mock('@/shared/app/sheetRequest', () => ({
  useSheetOpener: () => mockOpenSheet,
}));

const mockShowNotice = jest.fn();
jest.mock('@/shared/ui/Notice', () => ({
  NOTICE_LONG_MS: 8000,
  showNotice: (options: unknown) => mockShowNotice(options),
}));

const mockRequestSyncRefresh = jest.fn();
jest.mock('@/shared/native/syncRefresh', () => ({
  requestSyncRefresh: () => mockRequestSyncRefresh(),
}));

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));

const mockReadPlannedWorkout = jest.fn();
jest.mock('@/features/recording/lib/plannedWorkout', () => ({
  readPlannedWorkout: (id: number) => mockReadPlannedWorkout(id),
}));

const { strength } = jest.requireMock('veloqrs') as {
  strength: Record<string, jest.Mock>;
};

interface TestSet {
  reps?: number;
  weightKg?: number;
  displayWeight?: number;
  durationSecs?: number;
  warmUp: boolean;
  done: boolean;
  needsValue?: boolean;
  workingNo?: number;
}

function set(reps: number, weightKg: number, done = false): TestSet {
  return { reps, weightKg, displayWeight: weightKg, warmUp: false, done, needsValue: false };
}

function exercise(displayName: string, sets: TestSet[], extra: Record<string, unknown> = {}) {
  return {
    category: 0,
    name: 1,
    labelKey: displayName.toLowerCase().replace(' ', '_'),
    displayName,
    equipment: 'barbell',
    oneSided: false,
    weighted: true,
    timed: false,
    sets,
    ...extra,
  };
}

function session(exercises: ReturnType<typeof exercise>[], extra = {}): FfiLiveStrengthSession {
  return {
    id: 'live-1',
    weightUnit: 0,
    begun: false,
    exercises,
    groups: [],
    currentExercise: 0,
    currentSet: 0,
    ...extra,
  } as unknown as FfiLiveStrengthSession;
}

const START: FfiStrengthStartData = {
  live: false,
  groups: [
    {
      signature: '0.1,23.2',
      times: 3,
      lastDoneDays: 4,
      latestActivityId: 'watch-9',
      muscles: [{ slug: 'chest', intensity: 2 }],
      equipment: ['barbell', 'dumbbell'],
      exerciseNames: ['Bench Press', 'Bent Over Row'],
    },
  ],
  workouts: [{ id: 'saved-1', name: 'Push day', exerciseCount: 4, setCount: 12 }],
  removed: [],
};

const BENCH_AND_ROW = session([
  exercise('Bench Press', [set(20, 40), set(20, 40), set(10, 40)]),
  exercise('Bent Over Row', [set(12, 30)]),
]);

function editsSent() {
  return strength.editLiveStrengthSession.mock.calls.map((call) => call[0]);
}

function answerNextEditWith(next: FfiLiveStrengthSession, prefilledDaysAgo?: number) {
  strength.editLiveStrengthSession.mockReturnValueOnce({
    session: next,
    prefilledDaysAgo,
    carriedTo: [],
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  Object.values(strength).forEach((mock) => mock.mockReset());
  strength.getStrengthStartData.mockReturnValue(START);
  strength.getLiveStrengthSession.mockReturnValue(null);
});

function renderRecorder() {
  return render(<StrengthRecorder activityType="WeightTraining" />);
}

describe('the start screen', () => {
  it('opens the past-session form from its own action, without starting a session', () => {
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-start-log-past'));

    expect(screen.getByTestId('review-form')).toBeTruthy();
    expect(strength.startLiveStrengthSession).not.toHaveBeenCalled();
  });

  it('offers past sessions grouped by their exercises and starts the latest of one', () => {
    strength.startLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
    renderRecorder();

    expect(screen.getByText('Bench Press, Bent Over Row')).toBeTruthy();
    expect(
      screen.getByText(
        'strength.picker.equipment.barbell, strength.picker.equipment.dumbbell · strength.recorder.groupCaption:strength.recorder.groupAgo:4,strength.recorder.groupDone:3'
      )
    ).toBeTruthy();
    expect(screen.getByText('Push day')).toBeTruthy();

    fireEvent.press(screen.getByTestId('strength-start-group-0'));

    expect(strength.startLiveStrengthSession).toHaveBeenCalledWith(
      { kind: 'Activity', id: 'watch-9' },
      expect.any(Number)
    );
    expect(screen.getByTestId('strength-set-0-0')).toBeTruthy();
    expect(screen.getByTestId('strength-set-1-0')).toBeTruthy();
  });

  vaultIt('leads the caption with no equipment part when the group has none', () => {
    strength.getStrengthStartData.mockReturnValueOnce({
      ...START,
      groups: [{ ...START.groups[0], equipment: [] }],
    });
    renderRecorder();

    expect(
      screen.getByText(
        'strength.recorder.groupCaption:strength.recorder.groupAgo:4,strength.recorder.groupDone:3'
      )
    ).toBeTruthy();
  });

  vaultIt('names an unknown equipment slug as other', () => {
    strength.getStrengthStartData.mockReturnValueOnce({
      ...START,
      groups: [{ ...START.groups[0], equipment: ['flywheel'] }],
    });
    renderRecorder();

    expect(
      screen.getByText(
        'strength.picker.equipment.other · strength.recorder.groupCaption:strength.recorder.groupAgo:4,strength.recorder.groupDone:3'
      )
    ).toBeTruthy();
  });

  it('starts a saved workout and a blank session', () => {
    strength.startLiveStrengthSession.mockReturnValue(session([]));
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-start-workout-0'));
    expect(strength.startLiveStrengthSession).toHaveBeenLastCalledWith(
      { kind: 'Workout', id: 'saved-1' },
      expect.any(Number)
    );
  });

  it('lists a removed workout and restores it once, then shows it among the saved ones', () => {
    const removedRow = { id: 'gone-1', name: 'Legs', exerciseCount: 3, setCount: 9 };
    strength.getStrengthStartData
      .mockReturnValueOnce({ ...START, workouts: [], removed: [removedRow] })
      .mockReturnValueOnce({ ...START, workouts: [removedRow], removed: [] });
    renderRecorder();

    expect(screen.getByText('strength.recorder.removedWorkouts')).toBeTruthy();
    expect(screen.getByText('Legs')).toBeTruthy();
    expect(screen.queryByTestId('strength-start-workout-0')).toBeNull();

    fireEvent.press(screen.getByTestId('strength-start-removed-restore-0'));

    expect(strength.recoverStrengthWorkout).toHaveBeenCalledTimes(1);
    expect(strength.recoverStrengthWorkout).toHaveBeenCalledWith('gone-1');
    expect(screen.queryByText('strength.recorder.removedWorkouts')).toBeNull();
    expect(screen.getByTestId('strength-start-workout-0')).toBeTruthy();
  });

  vaultIt('heads each list of rows in the group heading role', () => {
    const removedRow = { id: 'gone-1', name: 'Legs', exerciseCount: 3, setCount: 9 };
    strength.getStrengthStartData.mockReturnValueOnce({ ...START, removed: [removedRow] });
    renderRecorder();

    for (const key of [
      'strength.recorder.previousSessions',
      'strength.recorder.savedWorkouts',
      'strength.recorder.removedWorkouts',
    ]) {
      const style = StyleSheet.flatten(screen.getByRole('header', { name: key }).props.style);
      expect(style.fontSize).toBe(typography.sectionHeader.fontSize);
      expect(style.textTransform).toBe(typography.sectionHeader.textTransform);
      expect(style.color).toBe(colors.textSecondary);
    }
  });

  it('offers no removed section when nothing was removed', () => {
    renderRecorder();

    expect(screen.queryByText('strength.recorder.removedWorkouts')).toBeNull();
  });

  it('starts empty from the blank button', () => {
    strength.startLiveStrengthSession.mockReturnValue(session([]));
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-start-blank'));

    expect(strength.startLiveStrengthSession).toHaveBeenCalledWith(
      { kind: 'Blank' },
      expect.any(Number)
    );
  });

  it('starts from the planned workout, sending each line as the engine reads it', () => {
    mockReadPlannedWorkout.mockReturnValue({
      name: 'Upper day',
      lines: [
        { kind: 'work', text: 'Bench 18.5kg per hand 12/10/8', durationSeconds: null },
        { kind: 'rest', text: '', durationSeconds: 90 },
        { kind: 'work', text: 'Plank', durationSeconds: 60 },
      ],
    });
    strength.startLiveStrengthSessionFromPlan.mockReturnValue(BENCH_AND_ROW);
    render(<StrengthRecorder activityType="WeightTraining" pairedEventId={7} />);

    expect(mockReadPlannedWorkout).toHaveBeenCalledWith(7);
    fireEvent.press(screen.getByTestId('strength-start-plan'));

    expect(strength.startLiveStrengthSessionFromPlan).toHaveBeenCalledWith(
      ['Bench 18.5kg per hand 12/10/8', 'Rest 90 sec', 'Plank 60 sec'],
      expect.any(Number)
    );
    expect(screen.getByTestId('strength-set-0-0')).toBeTruthy();
  });

  it('offers no plan start when the event has no plan to read', () => {
    mockReadPlannedWorkout.mockReturnValue(null);
    render(<StrengthRecorder activityType="WeightTraining" pairedEventId={7} />);

    expect(screen.queryByTestId('strength-start-plan')).toBeNull();
    expect(screen.getByTestId('strength-start-blank')).toBeTruthy();
  });

  it('opens straight on the session the engine is holding', () => {
    strength.getLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
    renderRecorder();

    expect(screen.getByTestId('strength-set-0-0')).toBeTruthy();
    expect(strength.startLiveStrengthSession).not.toHaveBeenCalled();
  });
});

describe('the session screen', () => {
  beforeEach(() => {
    strength.getLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
  });

  it('adds a copy of a set below it when plus is tapped', () => {
    renderRecorder();
    answerNextEditWith(
      session([
        exercise('Bench Press', [set(20, 40), set(20, 40), set(20, 40), set(10, 40)]),
        exercise('Bent Over Row', [set(12, 30)]),
      ])
    );

    fireEvent.press(screen.getByTestId('strength-set-0-1-chip'));
    fireEvent.press(screen.getByTestId('strength-set-0-1-add'));

    expect(editsSent()).toEqual([{ kind: 'AddSet', exercise: 0, set: 1 }]);
    expect(screen.getByTestId('strength-set-0-3')).toBeTruthy();
  });

  it("draws the engine's flow-down result in the reps of every set it changed", () => {
    renderRecorder();
    answerNextEditWith(
      session([
        exercise('Bench Press', [set(19, 40), set(19, 40), set(10, 40)]),
        exercise('Bent Over Row', [set(12, 30)]),
      ])
    );

    fireEvent.press(screen.getByTestId('strength-set-0-1-chip'));
    fireEvent.press(screen.getByTestId('strength-set-0-1-select'));

    expect(screen.getByTestId('strength-set-0-0-reps').props.accessibilityLabel).toContain('19');
    expect(screen.getByTestId('strength-set-0-1-reps').props.accessibilityLabel).toContain('19');
    expect(screen.getByTestId('strength-set-0-2-reps').props.accessibilityLabel).toContain('10');
  });

  it('reads a pound athlete in pounds', () => {
    const pounds = session([exercise('Bench Press', [{ ...set(20, 40), displayWeight: 88.2 }])], {
      weightUnit: 1,
    });
    strength.getLiveStrengthSession.mockReturnValue(pounds);
    renderRecorder();

    expect(screen.getByTestId('strength-set-0-0-weight-text').props.children).toBe(
      'strength.recorder.weightLb:88.2'
    );
  });

  it('draws no weight stepper on a set, and an unweighted lift reads BW and opens the editor on weight', async () => {
    const situps = session([
      exercise('Sit Up', [set(15, 0)], { weighted: false, equipment: 'bodyweight' }),
    ]);
    strength.getLiveStrengthSession.mockReturnValue(situps);
    renderRecorder();
    mockOpenSheet.mockResolvedValueOnce(true);

    expect(screen.queryByTestId('strength-set-0-0-weight-plus')).toBeNull();
    expect(screen.queryByTestId('strength-set-0-0-reps-plus')).toBeNull();
    expect(screen.getByTestId('strength-set-0-0-weight-text').props.children).toBe(
      'strength.recorder.bodyweightShort'
    );
    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-set-0-0-weight'));
    });

    expect(mockOpenSheet).toHaveBeenCalledWith('sheets/strength-set', {
      exercise: 0,
      set: 0,
      field: 'weight',
    });
  });

  it('opens the set editor on the tapped field and reads the session again when it settles', async () => {
    strength.getLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
    renderRecorder();
    mockOpenSheet.mockResolvedValueOnce({ kind: 'cancelled' });
    const reads = strength.getLiveStrengthSession.mock.calls.length;

    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-set-0-1-reps'));
    });

    expect(mockOpenSheet).toHaveBeenCalledWith('sheets/strength-set', {
      exercise: 0,
      set: 1,
      field: 'reps',
    });
    expect(strength.getLiveStrengthSession.mock.calls.length).toBeGreaterThan(reads);
    expect(editsSent()).toEqual([]);
  });

  it('reads a hold as a duration and opens the editor on time', async () => {
    const hold = session([
      exercise('Plank', [{ durationSecs: 75, warmUp: false, done: false, needsValue: false }], {
        equipment: 'bodyweight',
        weighted: false,
        timed: true,
      }),
    ]);
    strength.getLiveStrengthSession.mockReturnValue(hold);
    renderRecorder();
    mockOpenSheet.mockResolvedValueOnce(true);

    expect(screen.getByTestId('strength-set-0-0-duration-text').props.children).toBe('1:15');
    expect(screen.queryByTestId('strength-set-0-0-reps')).toBeNull();
    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-set-0-0-duration'));
    });

    expect(mockOpenSheet).toHaveBeenCalledWith('sheets/strength-set', {
      exercise: 0,
      set: 0,
      field: 'time',
    });
  });

  it('opens the editor instead of ticking a set that needs a value', async () => {
    const empty = session([
      exercise('Bench Press', [{ warmUp: false, done: false, needsValue: true }]),
    ]);
    strength.getLiveStrengthSession.mockReturnValue(empty);
    renderRecorder();
    mockOpenSheet.mockResolvedValueOnce(true);

    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-set-0-0-done'));
    });

    expect(mockOpenSheet).toHaveBeenCalledWith('sheets/strength-set', {
      exercise: 0,
      set: 0,
      field: 'reps',
    });
    expect(editsSent()).toEqual([]);
  });

  it('draws a done set as a checked tick, a next set marked and the rest plain', () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([exercise('Bench Press', [set(20, 40, true), set(20, 40), set(20, 40)])], {
        currentSet: 1,
      })
    );
    renderRecorder();

    expect(screen.getByTestId('strength-set-0-0-done').props.accessibilityState.checked).toBe(true);
    const flat = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style) ?? {};
    expect(flat('strength-set-0-0').opacity).toBeUndefined();
    expect(flat('strength-set-0-0').backgroundColor).toBe(colors.successBg);
    expect(flat('strength-set-0-1').backgroundColor).not.toBe(
      flat('strength-set-0-2').backgroundColor
    );
  });

  it('reads a row as one checkbox with its figures', () => {
    renderRecorder();

    const row = screen.getByTestId('strength-set-0-0');
    expect(row.props.accessibilityRole).toBe('checkbox');
    expect(row.props.accessibilityLabel).toContain('Bench Press');
    expect(row.props.accessibilityActions.map((a: { name: string }) => a.name)).toEqual([
      'editWeight',
      'editReps',
      'setOptions',
    ]);
  });

  it('shows the exercises grouped when the engine answers with a group', () => {
    renderRecorder();
    answerNextEditWith(
      session([
        exercise('Bench Press', [set(20, 40)], { groupNo: 1 }),
        exercise('Bent Over Row', [set(12, 30)], { groupNo: 1 }),
      ])
    );

    act(() => {
      screen.getByTestId('strength-exercise-1-handle').props.onAccessibilityAction({
        nativeEvent: { actionName: 'groupWithPrevious' },
      });
    });

    expect(editsSent()).toEqual([{ kind: 'Group', exercise: 1, to: 0 }]);
    expect(screen.getAllByTestId('strength-group-1-rest')).toHaveLength(1);
  });

  it('moves an exercise up or down by the accessibility actions on its handle', () => {
    renderRecorder();
    answerNextEditWith(BENCH_AND_ROW);
    answerNextEditWith(BENCH_AND_ROW);

    act(() => {
      screen.getByTestId('strength-exercise-1-handle').props.onAccessibilityAction({
        nativeEvent: { actionName: 'moveUp' },
      });
      screen.getByTestId('strength-exercise-0-handle').props.onAccessibilityAction({
        nativeEvent: { actionName: 'moveDown' },
      });
    });

    expect(editsSent()).toEqual([
      { kind: 'MoveExercise', exercise: 1, to: 0 },
      { kind: 'MoveExercise', exercise: 0, to: 1 },
    ]);
  });

  it('ticks a set done and starts the rest after it', () => {
    renderRecorder();
    answerNextEditWith(BENCH_AND_ROW);
    answerNextEditWith(session(BENCH_AND_ROW.exercises as never, { restStartedAt: 100 }));

    fireEvent.press(screen.getByTestId('strength-set-0-0-done'));

    expect(editsSent()).toEqual([
      { kind: 'CompleteSet', exercise: 0, set: 0 },
      { kind: 'StartRest' },
    ]);
    expect(screen.getByTestId('strength-rest-skip')).toBeTruthy();
  });

  it('starts no rest after the last set is done', () => {
    renderRecorder();
    answerNextEditWith(session(BENCH_AND_ROW.exercises as never, { currentExercise: undefined }));

    fireEvent.press(screen.getByTestId('strength-set-1-0-done'));

    expect(editsSent()).toEqual([{ kind: 'CompleteSet', exercise: 1, set: 0 }]);
  });

  it('reopens a done set that is tapped again', () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([exercise('Bench Press', [set(20, 40, true)])])
    );
    renderRecorder();
    answerNextEditWith(BENCH_AND_ROW);

    fireEvent.press(screen.getByTestId('strength-set-0-0-done'));

    expect(editsSent()).toEqual([{ kind: 'ReopenSet', exercise: 0, set: 0 }]);
  });

  it('does a tapped set next', () => {
    renderRecorder();
    answerNextEditWith(BENCH_AND_ROW);

    fireEvent.press(screen.getByTestId('strength-set-0-2-chip'));
    fireEvent.press(screen.getByTestId('strength-set-0-2-select'));

    expect(editsSent()).toEqual([{ kind: 'SelectSet', exercise: 0, set: 2 }]);
  });

  it('sets a warm-up and a side from the menu of the set chip of a set', () => {
    const oneArm = session([exercise('Single Arm Row', [set(10, 20)], { oneSided: true })]);
    strength.getLiveStrengthSession.mockReturnValue(oneArm);
    renderRecorder();
    answerNextEditWith(oneArm);
    answerNextEditWith(oneArm);

    fireEvent.press(screen.getByTestId('strength-set-0-0-chip'));
    fireEvent.press(screen.getByTestId('strength-set-0-0-warm-up'));
    fireEvent.press(screen.getByTestId('strength-set-0-0-chip'));
    fireEvent.press(screen.getByTestId('strength-set-0-0-side-left'));

    expect(editsSent()).toEqual([
      { kind: 'SetWarmUp', exercise: 0, set: 0, flag: true },
      { kind: 'SetSide', exercise: 0, set: 0, text: 'left' },
    ]);
  });

  it("sets a lift's rest from a preset of its menu, with off as 0", () => {
    renderRecorder();
    answerNextEditWith(BENCH_AND_ROW);
    answerNextEditWith(BENCH_AND_ROW);

    fireEvent.press(screen.getByTestId('strength-exercise-0-menu'));
    fireEvent.press(screen.getByTestId('strength-exercise-0-rest-90'));
    fireEvent.press(screen.getByTestId('strength-exercise-0-menu'));
    fireEvent.press(screen.getByTestId('strength-exercise-0-rest-0'));

    expect(editsSent()).toEqual([
      { kind: 'ExerciseRest', exercise: 0, value: 90 },
      { kind: 'ExerciseRest', exercise: 0, value: 0 },
    ]);
  });

  it('offers a stored rest that is off the preset list, marked as the current one', () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([exercise('Bench Press', [set(20, 40)], { restSecs: 75, restAfterSecs: 75 })])
    );
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-exercise-0-menu'));

    expect(screen.getByTestId('strength-exercise-0-rest-75')).toBeTruthy();
  });

  it('groups a lift with the one below from its menu, and ungroups a grouped one', () => {
    const three = session([
      exercise('Bench Press', [set(20, 40)]),
      exercise('Bent Over Row', [set(12, 30)]),
      exercise('Curl', [set(10, 15)], { groupNo: 3 }),
    ]);
    strength.getLiveStrengthSession.mockReturnValue(three);
    renderRecorder();
    answerNextEditWith(three);
    answerNextEditWith(three);

    fireEvent.press(screen.getByTestId('strength-exercise-0-menu'));
    fireEvent.press(screen.getByTestId('strength-exercise-0-group-next'));
    fireEvent.press(screen.getByTestId('strength-exercise-2-menu'));
    fireEvent.press(screen.getByTestId('strength-exercise-2-ungroup'));

    expect(editsSent()).toEqual([
      { kind: 'Group', exercise: 1, to: 0 },
      { kind: 'Ungroup', exercise: 2 },
    ]);
  });

  it('removes a set from its chip menu and a lift from its menu, at once', () => {
    renderRecorder();
    answerNextEditWith(BENCH_AND_ROW);
    answerNextEditWith(BENCH_AND_ROW);

    fireEvent.press(screen.getByTestId('strength-set-0-0-chip'));
    fireEvent.press(screen.getByTestId('strength-set-0-0-remove'));
    fireEvent.press(screen.getByTestId('strength-exercise-1-menu'));
    fireEvent.press(screen.getByTestId('strength-exercise-1-remove'));

    expect(editsSent()).toEqual([
      { kind: 'RemoveSet', exercise: 0, set: 0 },
      { kind: 'RemoveExercise', exercise: 1 },
    ]);
  });

  it('adds a set after the last one from the header', () => {
    renderRecorder();
    answerNextEditWith(BENCH_AND_ROW);

    fireEvent.press(screen.getByTestId('strength-exercise-0-add-set'));

    expect(editsSent()).toEqual([{ kind: 'AddSet', exercise: 0 }]);
  });

  it('plans the rest of a group once, from the group header presets', () => {
    const grouped = session(
      [
        exercise('Bench Press', [set(20, 40)], { groupNo: 2 }),
        exercise('Bent Over Row', [set(12, 30)], { groupNo: 2 }),
      ],
      { groups: [{ groupNo: 2, restSecs: 60 }] }
    );
    strength.getLiveStrengthSession.mockReturnValue(grouped);
    renderRecorder();
    answerNextEditWith(grouped);

    fireEvent.press(screen.getByTestId('strength-group-2-rest'));
    fireEvent.press(screen.getByTestId('strength-group-2-rest-90'));
    // A member of a group has no rest of its own to set.
    fireEvent.press(screen.getByTestId('strength-exercise-0-menu'));

    expect(screen.queryByTestId('strength-exercise-0-rest-90')).toBeNull();
    expect(editsSent()).toEqual([{ kind: 'GroupRest', groupNo: 2, value: 90 }]);
  });

  it('captions a lift with the days since it was last done and its rest', () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([
        exercise('Bench Press', [set(20, 40)], { lastDaysAgo: 3, restAfterSecs: 90 }),
        exercise('Bent Over Row', [set(12, 30)], {}),
      ])
    );
    renderRecorder();

    expect(
      screen.getByText(
        'strength.recorder.captionJoin:strength.recorder.lastAgo:3,strength.recorder.setRest:1:30'
      )
    ).toBeTruthy();
    expect(
      screen.getByText(
        'strength.recorder.captionJoin:strength.recorder.firstTime,strength.recorder.restOff'
      )
    ).toBeTruthy();
  });

  vaultIt('draws a group member caption without the rest', () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([
        exercise('Bench Press', [set(20, 40)], { groupNo: 1, lastDaysAgo: 3, restAfterSecs: 60 }),
        exercise('Bent Over Row', [set(12, 30)], { groupNo: 1, restAfterSecs: 60 }),
      ])
    );
    renderRecorder();

    expect(screen.getByText('strength.recorder.lastAgo:3')).toBeTruthy();
    expect(screen.getByText('strength.recorder.firstTime')).toBeTruthy();
    expect(screen.queryByText(/setRest/)).toBeNull();
  });

  it('adds an exercise from the picker', () => {
    renderRecorder();
    answerNextEditWith(
      session([
        ...(BENCH_AND_ROW.exercises as never[]),
        exercise('Curl', [set(10, 15)], { category: 7, name: 4 }),
      ]),
      3
    );

    fireEvent.press(screen.getByTestId('strength-add-exercise'));
    fireEvent.press(screen.getByTestId('picker-row-curl'));

    expect(editsSent()).toEqual([{ kind: 'AddExercise', category: 7, name: 4 }]);
    expect(screen.getByTestId('strength-set-2-0')).toBeTruthy();
  });

  it('keeps the session as it was when the engine refuses a change', () => {
    renderRecorder();
    strength.editLiveStrengthSession.mockImplementationOnce(() => {
      throw new Error('no set 9 of exercise 0');
    });

    fireEvent.press(screen.getByTestId('strength-set-0-0-done'));

    expect(screen.getByTestId('strength-set-0-2')).toBeTruthy();
    expect(screen.getByText('strength.recorder.refused')).toBeTruthy();
  });

  it('discards the session after a confirmation and returns to the start screen', () => {
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-discard'));
    expect(strength.discardLiveStrengthSession).not.toHaveBeenCalled();
    act(() => (mockConfirm.mock.calls[0]![0] as { onConfirm: () => void }).onConfirm());

    expect(strength.discardLiveStrengthSession).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('strength-start-blank')).toBeTruthy();
  });

  it('leaving the review returns to the workout with every set, and nothing is discarded', () => {
    const view = renderRecorder();

    fireEvent.press(screen.getByTestId('strength-finish'));
    expect(screen.getByTestId('strength-review-save')).toBeTruthy();

    fireEvent.press(screen.getByTestId('strength-review-back'));

    expect(screen.queryByTestId('strength-review-save')).toBeNull();
    expect(screen.getByTestId('strength-set-0-2')).toBeTruthy();
    expect(screen.getByTestId('strength-set-1-0')).toBeTruthy();
    expect(screen.getByTestId('strength-finish')).toBeTruthy();
    expect(mockConfirm).not.toHaveBeenCalled();
    expect(strength.discardLiveStrengthSession).not.toHaveBeenCalled();

    view.unmount();
    expect(strength.discardLiveStrengthSession).not.toHaveBeenCalled();
  });

  vaultIt(
    'keeps the sets on a scroll view that meets the keyboard, so a lower weight field is not covered',
    () => {
      renderRecorder();

      const clearance = screen.UNSAFE_getByType(KeyboardClearance);
      expect(clearance.findByType(ScrollView).props).toMatchObject(formKeyboardProps);
    }
  );
});

describe('saving the review', () => {
  const entry = { id: 'r-1' };

  async function saveReview() {
    const view = renderRecorder();
    fireEvent.press(screen.getByTestId('strength-finish'));
    fireEvent.changeText(screen.getByTestId('strength-review-name'), 'Leg day');
    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-review-save'));
    });
    return view;
  }

  beforeEach(() => {
    mockFinishSession.mockReset();
    mockSavedNoticeKey.mockReset();
    mockReturnTo.mockReset();
    mockShowNotice.mockReset();
    mockRequestSyncRefresh.mockReset();
    strength.getLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
  });

  it('finishes the session through the engine under the signed-in athlete, not the manual form', async () => {
    mockFinishSession.mockResolvedValue({ kind: 'saved', entry, kept: null, upload: null });
    mockSavedNoticeKey.mockReturnValue(null);

    const view = await saveReview();

    expect(mockFinishSession).toHaveBeenCalledWith({
      name: 'Leg day',
      rpe: null,
      ownerId: 'i42',
    });
    expect(screen.queryByTestId('review-form')).toBeNull();
    expect(mockRequestSyncRefresh).toHaveBeenCalledTimes(1);
    expect(mockShowNotice).not.toHaveBeenCalled();
    expect(mockReturnTo).toHaveBeenCalledWith('/');
    view.unmount();
    expect(strength.discardLiveStrengthSession).not.toHaveBeenCalled();
  });

  it('says where a session waits when it did not upload', async () => {
    mockFinishSession.mockResolvedValue({ kind: 'saved', entry, kept: null, upload: null });
    mockSavedNoticeKey.mockReturnValue('recording.savedQueued');

    await saveReview();

    expect(mockShowNotice).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'recording.savedQueued' })
    );
    expect(mockRequestSyncRefresh).not.toHaveBeenCalled();
    expect(mockReturnTo).toHaveBeenCalledWith('/');
  });

  it('falls back to the manual form and drops the live session when no set was done', async () => {
    mockFinishSession.mockResolvedValue({ kind: 'noSets' });

    await saveReview();

    expect(screen.getByTestId('review-form')).toBeTruthy();
    expect(strength.discardLiveStrengthSession).toHaveBeenCalledTimes(1);
    expect(mockReturnTo).not.toHaveBeenCalled();
  });

  it('keeps the review open and the session live when the engine refuses the finish', async () => {
    mockFinishSession.mockRejectedValue(new Error('no strength session is live'));

    const view = await saveReview();

    expect(screen.getByTestId('strength-review-save')).toBeTruthy();
    expect(mockReturnTo).not.toHaveBeenCalled();
    expect(strength.discardLiveStrengthSession).not.toHaveBeenCalled();
    view.unmount();
  });
});
