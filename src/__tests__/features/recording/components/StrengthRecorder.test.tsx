/**
 * Scenario: recording a strength session on the phone, from the start screen to the finish.
 * Expected behaviour: the screen holds none of the session. Each tap sends one edit to the
 * engine's live session and the screen draws the session the engine answers with, so a change
 * the engine carries down a run of sets, or a group it makes, appears as the engine returned it.
 */

import React from 'react';
import {
  AccessibilityInfo,
  AppState,
  Dimensions,
  PixelRatio,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import {
  FfiFocusPhase,
  FfiUploadOutcome,
  type FfiFocusState,
  type FfiLiveStrengthSession,
  type FfiStrengthStartData,
} from 'veloqrs';

import { StrengthImportSheet } from '@/features/recording/components/StrengthImportSheet';
import { StrengthRecorder } from '@/features/recording/components/StrengthRecorder';
import { STRENGTH_NOW_BAR_HEIGHT } from '@/features/recording/components/StrengthNowBar';
import { KeyboardClearance } from '@/shared/ui/KeyboardClearance';
import { formKeyboardProps } from '@/shared/ui/ScreenScrollView';
import { colors, typography } from '@/theme';
import { stubHardwareBack } from '@/__tests__/__shared__/hardwareBack';

jest.mock('expo-router', () => {
  const actual = jest.requireActual('expo-router');
  const { View } = require('react-native');
  function Stack() {
    return null;
  }
  // The header the live screen sets is drawn here, so a test reads its title and its actions.
  Stack.Screen = function Screen({
    options,
  }: {
    options?: {
      headerTitle?: string | (() => React.ReactNode);
      headerRight?: () => React.ReactNode;
    };
  }) {
    return (
      <View>
        {typeof options?.headerTitle === 'function' ? options.headerTitle() : null}
        {options?.headerRight?.()}
      </View>
    );
  };
  return { ...actual, Stack };
});

jest.mock('@/shared/native/engine', () => ({
  ...jest.requireActual('@/shared/native/engine'),
  getEngine: () => ({ ready: true }),
}));

const mockPickDocument = jest.fn();
jest.mock('expo-document-picker', () => ({
  ...jest.requireActual('expo-document-picker'),
  getDocumentAsync: (options: unknown) => mockPickDocument(options),
}));
jest.mock('expo-file-system', () => ({
  ...jest.requireActual('expo-file-system'),
  File: jest.fn(() => ({ bytes: async () => new Uint8Array([123, 125]) })),
}));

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
const mockChoose = jest.fn();
const mockInform = jest.fn();
jest.mock('@/shared/ui/dialog', () => ({
  ...jest.requireActual('@/shared/ui/dialog'),
  confirmAction: (options: unknown) => mockConfirm(options),
  chooseAction: (options: unknown) => mockChoose(options),
  inform: (options: unknown) => mockInform(options),
}));

const mockShareFile = jest.fn();
const mockShareFileBytes = jest.fn();
jest.mock('@/shared/native/shareFile', () => ({
  shareFile: (params: unknown) => mockShareFile(params),
  shareFileBytes: (params: unknown) => mockShareFileBytes(params),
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
  return {
    ManualEntry: ({ prefill }: { prefill?: unknown }) => (
      <View testID="review-form" accessibilityHint={JSON.stringify(prefill)} />
    ),
  };
});

jest.mock('@/features/recording/components/RpeSlider', () => ({ RpeSlider: () => null }));

const mockFinishSession = jest.fn();
const mockSavedNoticeKey = jest.fn();
jest.mock('@/features/recording/lib/strengthFinish', () => ({
  finishStrengthSession: (input: unknown) => mockFinishSession(input),
  keptReason: () => jest.requireActual('@/features/recording/lib/strengthFinish').keptReason(),
  savedNoticeKey: (outcome: unknown) => mockSavedNoticeKey(outcome),
}));

jest.mock('@/shared/app/AuthStore', () => ({
  useAuthStore: { getState: () => ({ athleteId: 'i42' }) },
}));

const mockReturnTo = jest.fn();
const mockNavigate = jest.fn();
jest.mock('@/shared/app/navigation', () => ({
  returnTo: (path: string) => mockReturnTo(path),
  navigateTo: (path: unknown) => mockNavigate(path),
  goBack: jest.fn(),
}));

const mockOpenSheet = jest.fn();
const mockSheetInput = jest.fn();
const mockResolve = jest.fn();
jest.mock('@/shared/app/sheetRequest', () => ({
  useSheetOpener: () => mockOpenSheet,
  useSheetRequest: () => ({ input: mockSheetInput(), missing: false, resolve: mockResolve }),
}));

const mockUpload = jest.fn();
jest.mock('@/features/recording/lib/upload/intervalsUploads', () => ({
  uploadRecordingNow: (id: string) => mockUpload(id),
}));

const mockShowNotice = jest.fn();
const mockRaiseNotices = jest.fn();
jest.mock('@/shared/ui/Notice', () => ({
  NOTICE_LONG_MS: 8000,
  showNotice: (options: unknown) => mockShowNotice(options),
  raiseNotices: (px: number) => mockRaiseNotices(px),
}));

const mockMedium = jest.fn();
jest.mock('@/shared/ui/haptics', () => ({
  ...jest.requireActual('@/shared/ui/haptics'),
  medium: () => mockMedium(),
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
    begun: true,
    startedAt: 1_700_000_000,
    exercises: exercises.map((e) => {
      let working = 0;
      return { ...e, sets: e.sets.map((s) => (s.warmUp ? s : { ...s, workingNo: ++working })) };
    }),
    groups: [],
    currentExercise: 0,
    currentSet: 0,
    setsDone: exercises.flatMap((e) => e.sets).filter((s) => s.done).length,
    setCount: exercises.flatMap((e) => e.sets).length,
    workingSetsDone: exercises.flatMap((e) => e.sets).filter((s) => s.done && !s.warmUp).length,
    volume: 0,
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

const BENCH_AND_ROW_EXERCISES = [
  exercise('Bench Press', [set(20, 40), set(20, 40), set(10, 40)]),
  exercise('Bent Over Row', [set(12, 30)]),
];
const BENCH_AND_ROW = session(BENCH_AND_ROW_EXERCISES);
const ONE_TICKED = session([
  exercise('Bench Press', [set(20, 40, true), set(20, 40), set(10, 40)]),
  exercise('Bent Over Row', [set(12, 30)]),
]);

function editsSent() {
  return strength.editLiveStrengthSession.mock.calls.map((call) => call[0]);
}

/** The focus the engine would read from a session: the set in hand, or why there is none. */
function focusOf(next: FfiLiveStrengthSession | null | undefined): FfiFocusState {
  const at = next?.currentExercise;
  const row = next?.currentSet;
  const lift = at == null ? undefined : next?.exercises[at];
  const found = row == null ? undefined : lift?.sets[row];
  const listed = next?.exercises.some((e) => e.sets.length > 0) ?? false;
  const resting = found != null && next?.restStartedAt != null;
  return {
    phase: !found
      ? listed
        ? FfiFocusPhase.Finished
        : FfiFocusPhase.Empty
      : resting
        ? FfiFocusPhase.Rest
        : FfiFocusPhase.Set,
    current: found
      ? {
          setNumber: (row as number) + 1,
          setCount: lift!.sets.length,
          reps: found.reps,
          weightKg: found.weightKg,
          displayWeight: found.displayWeight,
          durationSecs: found.durationSecs,
          weightUnit: 0,
        }
      : undefined,
    restStartedAt: resting ? next!.restStartedAt : undefined,
    restSecs: resting ? (next as unknown as { restSecs?: number }).restSecs : undefined,
    restEndsAt:
      resting && (next as unknown as { restSecs?: number }).restSecs != null
        ? next!.restStartedAt! + (next as unknown as { restSecs: number }).restSecs
        : undefined,
  } as unknown as FfiFocusState;
}

function answerNextEditWith(next: FfiLiveStrengthSession, prefilledDaysAgo?: number) {
  strength.editLiveStrengthSession.mockReturnValueOnce({
    session: next,
    focus: focusOf(next),
    prefilledDaysAgo,
    carriedTo: [],
  });
}

/** The engine answers a Stop with the session stopped at `endedAt`, and a Resume with it running. */
function engineStops(running: FfiLiveStrengthSession, endedAt = 1_700_002_712) {
  strength.editLiveStrengthSession.mockImplementation((edit: { kind: string }) => {
    const next = edit.kind === 'Stop' ? { ...running, endedAt } : running;
    return { session: next, focus: focusOf(next), carriedTo: [] };
  });
}

interface Choice {
  title: string;
  message?: string;
  cancelLabel?: string;
  onCancel?: () => void;
  actions?: { label: string; destructive?: boolean; onPress: () => void }[];
  confirmLabel?: string;
  onConfirm?: () => void;
}

const asked = (mock: jest.Mock): Choice => mock.mock.calls.at(-1)![0] as Choice;

/** Press Finish and take Finish in the alert that names the unticked sets. */
function finishUnticked() {
  fireEvent.press(screen.getByTestId('strength-finish'));
  act(() => asked(mockConfirm).onConfirm!());
}

beforeEach(() => {
  jest.clearAllMocks();
  Object.values(strength).forEach((mock) => mock.mockReset());
  strength.getStrengthStartData.mockReturnValue(START);
  strength.getLiveStrengthSession.mockReturnValue(null);
  strength.getLiveFocusState.mockImplementation(() =>
    focusOf(strength.getLiveStrengthSession() as FfiLiveStrengthSession | null)
  );
});

function renderRecorder() {
  return render(<StrengthRecorder activityType="WeightTraining" />);
}

// The nearest host carrying a press's hit slop, read off the rendered tree.
function pressHost(node: ReactTestInstance): ReactTestInstance {
  let current: ReactTestInstance | null = node;
  while (current && current.props.hitSlop === undefined) current = current.parent;
  if (!current) throw new Error('no pressable host');
  return current;
}

// The nearest view holding both presses: the row whose gap separates their drawn edges.
function sharedRow(a: ReactTestInstance, b: ReactTestInstance): ReactTestInstance {
  const ancestors = new Set<ReactTestInstance>();
  for (let n: ReactTestInstance | null = a; n; n = n.parent) ancestors.add(n);
  for (let n: ReactTestInstance | null = b; n; n = n.parent) {
    if (ancestors.has(n) && typeof n.type === 'string') return n;
  }
  throw new Error('no shared row');
}

// Side by side, two hit areas meet only if the row's gap is at least the slop each lends the other.
function expectHitAreasApart(a: ReactTestInstance, b: ReactTestInstance) {
  const left = pressHost(a);
  const right = pressHost(b);
  const gap = Number(StyleSheet.flatten(sharedRow(left, right).props.style)?.gap ?? 0);
  expect(gap).toBeGreaterThanOrEqual(left.props.hitSlop.right + right.props.hitSlop.left);
}

describe('the start screen', () => {
  it('opens the past-session form from its own action, without starting a session', () => {
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-start-log-past'));

    expect(screen.getByTestId('review-form')).toBeTruthy();
    expect(strength.startLiveStrengthSession).not.toHaveBeenCalled();
  });

  it('opens the import sheet with the picked file, and re-reads the saved list after it', async () => {
    mockPickDocument.mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///cache/DocumentPicker/s/Press.json', name: 'Press.json' }],
    });
    const added = { id: 'w9', name: 'Press', exerciseCount: 1, setCount: 3 };
    strength.getStrengthStartData
      .mockReturnValueOnce({ ...START, workouts: [] })
      .mockReturnValue({ ...START, workouts: [added] });
    mockOpenSheet.mockResolvedValue({ kind: 'selected', value: true });
    renderRecorder();

    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-start-import'));
    });

    expect(mockOpenSheet).toHaveBeenCalledWith(
      'sheets/strength-import',
      expect.objectContaining({ fileName: 'Press.json' })
    );
    expect(screen.getByTestId('strength-start-workout-0')).toBeTruthy();
  });

  it('changes nothing when the file picker is cancelled', async () => {
    mockPickDocument.mockResolvedValue({ canceled: true, assets: null });
    renderRecorder();

    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-start-import'));
    });

    expect(mockOpenSheet).not.toHaveBeenCalled();
    expect(strength.importStrengthWorkout).not.toHaveBeenCalled();
    expect(strength.getStrengthStartData).toHaveBeenCalledTimes(1);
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

  it.each([
    [
      'fit',
      'strength-start-workout-share-fit',
      'strengthWorkoutFit',
      { filename: 'Push_day.fit', bytes: new ArrayBuffer(3) },
    ],
    [
      'json',
      'strength-start-workout-share-json',
      'strengthWorkoutJson',
      { filename: 'Push_day.json', content: '{}' },
    ],
  ])('shares a saved workout as %s without starting it', async (kind, entry, method, file) => {
    strength[method]!.mockReturnValue(file);
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-start-workout-share-0'));
    await act(async () => fireEvent.press(screen.getByTestId(entry)));

    expect(strength[method]).toHaveBeenCalledWith('saved-1');
    const sent = kind === 'fit' ? mockShareFileBytes : mockShareFile;
    const { filename, ...body } = file;
    expect(sent).toHaveBeenCalledWith(expect.objectContaining({ ...body, name: filename, kind }));
    expect(strength.startLiveStrengthSession).not.toHaveBeenCalled();
    expect(mockInform).not.toHaveBeenCalled();
  });

  it('says in words that the engine would not write the file, and shares nothing', async () => {
    strength.strengthWorkoutFit!.mockImplementation(() => {
      throw Object.assign(new Error('VeloqError.Refused'), {
        tag: 'Refused',
        inner: { msg: 'the workout has no set' },
      });
    });
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-start-workout-share-0'));
    await act(async () => fireEvent.press(screen.getByTestId('strength-start-workout-share-fit')));

    expect(mockInform).toHaveBeenCalledWith({
      title: 'export.shareFailedTitle',
      message: 'strength.recorder.shareRefused',
    });
    expect(mockShareFileBytes).not.toHaveBeenCalled();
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

  it('gives the previous-sessions heading the whole row at a large text size, links below', () => {
    const get = Dimensions.get.bind(Dimensions);
    const spy = jest
      .spyOn(Dimensions, 'get')
      .mockImplementation((dim) => ({ ...get(dim), fontScale: 2 }));
    renderRecorder();

    const heading = screen.getByRole('header', { name: 'strength.recorder.previousSessions' });
    const basis: unknown[] = [];
    for (let n: ReactTestInstance | null = heading; n; n = n.parent) {
      const style = StyleSheet.flatten(n.props.style);
      if (style?.flexWrap === 'wrap') break;
      basis.push(style?.flexBasis);
    }
    spy.mockRestore();

    expect(basis).toContain('100%');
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
      ending: true,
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

    fireEvent.press(screen.getByTestId('strength-exercise-1-menu'));
    fireEvent.press(screen.getByTestId('strength-exercise-1-reorder'));
    act(() => {
      screen.getByTestId('strength-exercise-1-handle').props.onAccessibilityAction({
        nativeEvent: { actionName: 'groupWithPrevious' },
      });
    });

    expect(editsSent()).toEqual([{ kind: 'Group', exercise: 1, to: 0 }]);
    fireEvent.press(screen.getByTestId('strength-reorder-done'));
    expect(screen.getAllByTestId('strength-group-1-rest')).toHaveLength(1);
  });

  it('moves an exercise by the accessibility actions on its reorder handle, then shows the sets', () => {
    renderRecorder();
    expect(screen.queryByTestId('strength-exercise-0-handle')).toBeNull();
    answerNextEditWith(BENCH_AND_ROW);
    answerNextEditWith(BENCH_AND_ROW);

    fireEvent.press(screen.getByTestId('strength-header-menu'));
    fireEvent.press(screen.getByTestId('strength-menu-reorder'));
    expect(screen.queryByTestId('strength-set-0-0')).toBeNull();
    expect(screen.queryByTestId('strength-now-bar')).toBeNull();
    expect(screen.getByText('strength.setsCount:3')).toBeTruthy();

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
    fireEvent.press(screen.getByTestId('strength-reorder-done'));
    expect(screen.queryByTestId('strength-reorder-done')).toBeNull();
    expect(screen.getByTestId('strength-set-0-0')).toBeTruthy();
    expect(screen.getByTestId('strength-now-bar')).toBeTruthy();
  });

  vaultIt('leaves reorder mode on back without leaving the screen', () => {
    const back = stubHardwareBack();
    renderRecorder();
    fireEvent.press(screen.getByTestId('strength-header-menu'));
    fireEvent.press(screen.getByTestId('strength-menu-reorder'));

    let handled = false;
    act(() => {
      handled = back.press();
    });

    expect(handled).toBe(true);
    expect(screen.queryByTestId('strength-reorder-done')).toBeNull();
    expect(screen.getByTestId('strength-set-0-0')).toBeTruthy();
    back.restore();
  });

  it("a row's tick opens the end-set confirm, and confirming completes the set in one engine call", async () => {
    renderRecorder();
    mockOpenSheet.mockResolvedValueOnce({ kind: 'selected', value: 4 });
    answerNextEditWith(session(BENCH_AND_ROW.exercises as never, { restStartedAt: 100 }));
    const focusReads = strength.getLiveFocusState.mock.calls.length;

    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-set-0-0-done'));
    });

    expect(mockOpenSheet).toHaveBeenCalledWith('sheets/strength-set', {
      exercise: 0,
      set: 0,
      field: 'reps',
      ending: true,
    });
    expect(editsSent()).toEqual([{ kind: 'CompleteSet', exercise: 0, set: 0, value: 4 }]);
    expect(strength.getLiveFocusState.mock.calls.length).toBe(focusReads);
    expect(screen.getByTestId('strength-rest-start')).toBeTruthy();
  });

  it('starts no rest after the last set is done', async () => {
    renderRecorder();
    mockOpenSheet.mockResolvedValueOnce({ kind: 'selected', value: 12 });
    answerNextEditWith(session(BENCH_AND_ROW.exercises as never, { currentExercise: undefined }));

    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-set-1-0-done'));
    });

    expect(editsSent()).toEqual([{ kind: 'CompleteSet', exercise: 1, set: 0, value: 12 }]);
  });

  it('ends nothing when the confirm is closed any other way', async () => {
    renderRecorder();
    mockOpenSheet.mockResolvedValueOnce({ kind: 'cancelled' });

    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-set-0-0-done'));
    });

    expect(editsSent()).toEqual([]);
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

  it('removing a lift shows Undo, and Undo sends one Undo edit', () => {
    renderRecorder();
    answerNextEditWith(BENCH_AND_ROW);

    fireEvent.press(screen.getByTestId('strength-exercise-1-menu'));
    fireEvent.press(screen.getByTestId('strength-exercise-1-remove'));

    expect(mockMedium).toHaveBeenCalledTimes(1);
    const notice = mockShowNotice.mock.calls.at(-1)![0];
    expect(notice.message).toBe('strength.recorder.exerciseRemoved:Bent Over Row');
    expect(notice.action.label).toBe('common.undo');

    act(() => notice.action.onPress());

    expect(editsSent()).toEqual([{ kind: 'RemoveExercise', exercise: 1 }, { kind: 'Undo' }]);
  });

  it('removing a set shows Undo, and a refused removal shows the refusal without Undo', () => {
    renderRecorder();
    strength.editLiveStrengthSession.mockImplementationOnce(() => {
      throw new Error('no set 9 of exercise 0');
    });

    fireEvent.press(screen.getByTestId('strength-set-0-0-chip'));
    fireEvent.press(screen.getByTestId('strength-set-0-0-remove'));

    expect(mockMedium).not.toHaveBeenCalled();
    expect(mockShowNotice).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: expect.anything() })
    );
    expect(mockShowNotice).toHaveBeenLastCalledWith(
      expect.objectContaining({ message: 'strength.recorder.refused' })
    );

    answerNextEditWith(BENCH_AND_ROW);
    fireEvent.press(screen.getByTestId('strength-set-0-1-chip'));
    fireEvent.press(screen.getByTestId('strength-set-0-1-remove'));

    expect(mockMedium).toHaveBeenCalledTimes(1);
    expect(mockShowNotice).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message: 'strength.recorder.setRemoved',
        action: expect.objectContaining({ label: 'common.undo' }),
      })
    );
  });

  vaultIt(
    'the live screen lifts notices over its now bar and sets them back when it leaves',
    () => {
      const { unmount } = renderRecorder();

      expect(mockRaiseNotices).toHaveBeenLastCalledWith(STRENGTH_NOW_BAR_HEIGHT);

      unmount();

      expect(mockRaiseNotices).toHaveBeenLastCalledWith(0);
    }
  );

  it('adds a set after the last one from the header', () => {
    renderRecorder();
    answerNextEditWith(BENCH_AND_ROW);

    fireEvent.press(screen.getByTestId('strength-exercise-0-add-set'));

    expect(editsSent()).toEqual([{ kind: 'AddSet', exercise: 0 }]);
  });

  vaultIt('keeps the header menu hit area clear of Finish', () => {
    renderRecorder();

    expectHitAreasApart(
      screen.getByTestId('strength-header-menu'),
      screen.getByTestId('strength-finish')
    );
  });

  vaultIt("keeps a lift's add-set hit area clear of its menu", () => {
    renderRecorder();

    expectHitAreasApart(
      screen.getByTestId('strength-exercise-0-add-set'),
      screen.getByTestId('strength-exercise-0-menu')
    );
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

  it('Add exercise asks the picker for what follows the lift done last and adds the pick', async () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session(
        [
          exercise('Bench Press', [set(20, 40, true)], { category: 3, name: 5 }),
          exercise('Bent Over Row', [set(12, 30)], { category: 4, name: 6 }),
        ],
        { lastDoneExercise: 0 }
      )
    );
    mockOpenSheet.mockResolvedValueOnce({
      kind: 'selected',
      value: { category: 7, name: 4, displayName: 'Curl' },
    });
    answerNextEditWith(
      session([
        exercise('Bench Press', [set(20, 40, true)], { category: 3, name: 5 }),
        exercise('Bent Over Row', [set(12, 30)], { category: 4, name: 6 }),
        exercise('Curl', [set(10, 15)], { category: 7, name: 4 }),
      ])
    );
    renderRecorder();

    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-add-exercise'));
    });

    expect(mockOpenSheet).toHaveBeenCalledWith('sheets/exercise-picker', {
      gender: 'male',
      after: { category: 3, name: 5 },
    });
    expect(editsSent()).toEqual([{ kind: 'AddExercise', category: 7, name: 4 }]);
    expect(screen.getByTestId('strength-set-2-0')).toBeTruthy();
  });

  it('Add exercise follows the last lift on the list when none is done yet, and a cancel adds nothing', async () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([
        exercise('Bench Press', [set(20, 40)], { category: 3, name: 5 }),
        exercise('Bent Over Row', [set(12, 30)], { category: 4, name: 6 }),
      ])
    );
    mockOpenSheet.mockResolvedValueOnce({ kind: 'cancelled' });
    renderRecorder();

    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-add-exercise'));
    });

    expect(mockOpenSheet).toHaveBeenCalledWith('sheets/exercise-picker', {
      gender: 'male',
      after: { category: 4, name: 6 },
    });
    expect(editsSent()).toEqual([]);
  });

  vaultIt('shows plan notes above the first lift', () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([exercise('Bench Press', [set(20, 40)])], { notes: 'Pause the reps' })
    );
    renderRecorder();

    expect(screen.getByText('Pause the reps')).toBeTruthy();
  });

  vaultIt('shows a refused edit as a notice', async () => {
    renderRecorder();
    strength.editLiveStrengthSession.mockImplementationOnce(() => {
      throw new Error('no set 9 of exercise 0');
    });

    mockOpenSheet.mockResolvedValueOnce({ kind: 'selected', value: 8 });
    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-set-0-0-done'));
    });

    expect(mockShowNotice).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'strength.recorder.refused' })
    );
  });

  it('keeps the session as it was when the engine refuses a change', async () => {
    renderRecorder();
    strength.editLiveStrengthSession.mockImplementationOnce(() => {
      throw new Error('no set 9 of exercise 0');
    });

    mockOpenSheet.mockResolvedValueOnce({ kind: 'selected', value: 8 });
    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-set-0-0-done'));
    });

    expect(screen.getByTestId('strength-set-0-2')).toBeTruthy();
    expect(mockShowNotice).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'strength.recorder.refused' })
    );
  });

  it('a workout the engine reads as not begun is begun once when the screen opens', () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session(BENCH_AND_ROW_EXERCISES, { begun: false, startedAt: undefined })
    );
    answerNextEditWith(BENCH_AND_ROW);

    const view = renderRecorder();
    view.rerender(<StrengthRecorder activityType="WeightTraining" />);

    expect(editsSent()).toEqual([{ kind: 'Begin' }]);
  });

  it('sends no Begin for a workout the engine already reads as begun', () => {
    renderRecorder();

    expect(editsSent()).toEqual([]);
  });

  it('Change workout before any tick discards with no dialog and returns to the start screen', () => {
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-header-menu'));
    fireEvent.press(screen.getByTestId('strength-menu-change-workout'));

    expect(mockConfirm).not.toHaveBeenCalled();
    expect(strength.discardLiveStrengthSession).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('strength-start-blank')).toBeTruthy();
  });

  it('Discard workout after a tick asks first, and discards on confirm', () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([exercise('Bench Press', [set(20, 40, true), set(20, 40)])])
    );
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-header-menu'));
    expect(screen.queryByTestId('strength-menu-change-workout')).toBeNull();
    fireEvent.press(screen.getByTestId('strength-menu-discard'));
    expect(strength.discardLiveStrengthSession).not.toHaveBeenCalled();
    act(() => (mockConfirm.mock.calls[0]![0] as { onConfirm: () => void }).onConfirm());

    expect(strength.discardLiveStrengthSession).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('strength-start-blank')).toBeTruthy();
  });

  it('opens the focus view from the header menu, and the old button bar is gone', () => {
    renderRecorder();

    expect(screen.queryByTestId('strength-discard')).toBeNull();
    expect(screen.queryByTestId('strength-focus-open')).toBeNull();
    fireEvent.press(screen.getByTestId('strength-header-menu'));
    expect(screen.getByTestId('strength-menu-focus')).toBeTruthy();
  });

  it('Back closes the focus view and keeps the workout screen', () => {
    const back = stubHardwareBack();
    strength.getLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
    renderRecorder();
    fireEvent.press(screen.getByTestId('strength-now-focus'));

    let handled: unknown;
    act(() => {
      handled = back.press();
    });

    expect(handled).toBe(true);
    expect(screen.queryByTestId('strength-focus')).toBeNull();
    expect(screen.getByTestId('strength-session')).toBeTruthy();
    back.restore();
  });

  vaultIt("the focus view's weight stepper sends StepWeight for the set in hand", () => {
    strength.getLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
    answerNextEditWith(BENCH_AND_ROW);
    renderRecorder();
    fireEvent.press(screen.getByTestId('strength-now-focus'));

    fireEvent.press(screen.getByTestId('strength-focus-weight-plus'));

    expect(editsSent()).toEqual([{ kind: 'StepWeight', exercise: 0, set: 0, value: 1 }]);
  });

  vaultIt('Done in the focus view opens the set editor on a set that needs a value', () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([exercise('Bench Press', [{ ...set(20, 40), needsValue: true }])])
    );
    mockOpenSheet.mockResolvedValueOnce(undefined);
    renderRecorder();
    fireEvent.press(screen.getByTestId('strength-now-focus'));

    fireEvent.press(screen.getByTestId('strength-focus-advance'));

    expect(mockOpenSheet).toHaveBeenCalledWith('sheets/strength-set', {
      exercise: 0,
      set: 0,
      field: 'reps',
      ending: true,
    });
    expect(editsSent()).toEqual([]);
  });

  vaultIt("the header title renders the engine's set totals", () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([exercise('Bench Press', [set(20, 40, true), set(20, 40), set(10, 40)])])
    );
    renderRecorder();

    expect(screen.getByTestId('strength-header-sets').props.children).toBe(
      'strength.recorder.setsOfTotal:1,3'
    );
    expect(screen.getByTestId('strength-header-clock')).toBeTruthy();
  });

  it('leaving the review returns to the workout with every set, and nothing is discarded', () => {
    strength.getLiveStrengthSession.mockReturnValue(ONE_TICKED);
    engineStops(ONE_TICKED);
    const view = renderRecorder();

    finishUnticked();
    expect(screen.getByTestId('strength-review-save')).toBeTruthy();

    fireEvent.press(screen.getByTestId('strength-review-back'));

    expect(screen.queryByTestId('strength-review-save')).toBeNull();
    expect(screen.getByTestId('strength-set-0-2')).toBeTruthy();
    expect(screen.getByTestId('strength-set-1-0')).toBeTruthy();
    expect(screen.getByTestId('strength-finish')).toBeTruthy();
    expect(editsSent()).toEqual([{ kind: 'Stop' }, { kind: 'Resume' }]);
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

  vaultIt('keeps each column heading at least its default size when the text is doubled', () => {
    renderRecorder();

    for (const key of [
      'strength.recorder.columnSet',
      'strength.recorder.columnWeightKg',
      'strength.recorder.setFieldReps',
      'strength.recorder.columnDone',
    ]) {
      for (const heading of screen.getAllByText(key)) {
        expect(heading.props.maxFontSizeMultiplier * heading.props.minimumFontScale).toBeCloseTo(1);
      }
    }
  });
});

describe('the now bar', () => {
  const NOW = 1_700_000_100;

  beforeEach(() => jest.useFakeTimers({ now: NOW * 1000 }));
  afterEach(() => jest.useRealTimers());

  const resting = (restStartedAt: number, restSecs?: number) =>
    session(BENCH_AND_ROW_EXERCISES, { currentSet: 1, restStartedAt, restSecs });

  it('End set in the bar sends no edit until the confirm settles, then completes the set with the count', async () => {
    strength.getLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
    renderRecorder();
    answerNextEditWith(BENCH_AND_ROW);
    mockOpenSheet.mockResolvedValueOnce({ kind: 'selected', value: 4 });

    expect(screen.getByTestId('strength-now-caption').props.children).toBe(
      'strength.nowBar.setOf:Bench Press,1,3'
    );
    expect(screen.getByTestId('strength-now-figure').props.children).toBe(
      'strength.nowBar.weightByReps:strength.recorder.weightKg:40,20'
    );
    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-now-done'));
    });

    expect(mockOpenSheet).toHaveBeenCalledWith('sheets/strength-set', {
      exercise: 0,
      set: 0,
      field: 'reps',
      ending: true,
    });
    expect(editsSent()).toEqual([{ kind: 'CompleteSet', exercise: 0, set: 0, value: 4 }]);
  });

  it('End set in the bar sends no edit when the confirm is dismissed', async () => {
    strength.getLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
    renderRecorder();
    mockOpenSheet.mockResolvedValueOnce({ kind: 'cancelled' });

    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-now-done'));
    });

    expect(editsSent()).toEqual([]);
    expect(screen.getByTestId('strength-now-done')).toBeTruthy();
  });

  it('with every set done the bar offers Finish', () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([exercise('Bench Press', [set(20, 40, true)])], {
        currentExercise: undefined,
        currentSet: undefined,
        volume: 4250,
      })
    );
    engineStops(strength.getLiveStrengthSession() as FfiLiveStrengthSession);
    renderRecorder();

    expect(screen.getByTestId('strength-now-caption').props.children).toBe(
      'strength.nowBar.allDone'
    );
    expect(screen.getByTestId('strength-now-figure').props.children).toBe(
      'strength.nowBar.totals:strength.nowBar.sets:1,strength.recorder.weightKg:4,250'
    );
    fireEvent.press(screen.getByTestId('strength-now-finish'));

    expect(mockConfirm).not.toHaveBeenCalled();
    expect(editsSent()).toEqual([{ kind: 'Stop' }]);
    expect(screen.getByTestId('strength-review-save')).toBeTruthy();
  });

  it("an empty workout's bar offers Add exercise", async () => {
    mockOpenSheet.mockReturnValue(Promise.resolve({ kind: 'dismissed' }));
    strength.getLiveStrengthSession.mockReturnValue(
      session([], { currentExercise: undefined, currentSet: undefined })
    );
    renderRecorder();

    expect(screen.getByTestId('strength-now-caption').props.children).toBe(
      'strength.nowBar.emptyHint'
    );
    expect(screen.getByTestId('strength-now-figure').props.children).toBe(
      'strength.recorder.noSets'
    );
    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-now-add'));
    });

    expect(mockOpenSheet).toHaveBeenCalledWith('sheets/exercise-picker', {
      gender: 'male',
      after: null,
    });
  });

  it('past the rest end the bar counts overtime, and Start set sends EndRest', () => {
    strength.getLiveStrengthSession.mockReturnValue(resting(NOW - 80, 90));
    renderRecorder();
    answerNextEditWith(BENCH_AND_ROW);

    expect(screen.getByTestId('strength-rest-elapsed').props.children).toBe('0:10');
    act(() => jest.advanceTimersByTime(22_000));
    expect(screen.getByTestId('strength-rest-elapsed').props.children).toBe('+0:12');
    fireEvent.press(screen.getByTestId('strength-rest-start'));

    expect(editsSent()).toEqual([{ kind: 'EndRest' }]);
  });

  it("+15 s in the bar sends one AdjustRest of 1 and the countdown takes the engine's new end", () => {
    strength.getLiveStrengthSession.mockReturnValue(resting(NOW - 30, 90));
    renderRecorder();
    answerNextEditWith(
      session(BENCH_AND_ROW_EXERCISES, { currentSet: 1, restStartedAt: NOW - 30, restSecs: 105 })
    );

    expect(screen.getByTestId('strength-rest-elapsed').props.children).toBe('1:00');
    fireEvent.press(screen.getByTestId('strength-now-rest-longer'));

    expect(editsSent()).toEqual([{ kind: 'AdjustRest', value: 1 }]);
    expect(screen.getByTestId('strength-rest-elapsed').props.children).toBe('1:15');
  });

  vaultIt('counts up with no drain line and no rest controls when the rest is off', () => {
    strength.getLiveStrengthSession.mockReturnValue(resting(NOW - 65));
    renderRecorder();

    expect(screen.getByTestId('strength-rest-elapsed').props.children).toBe('1:05');
    expect(screen.queryByTestId('strength-now-drain')).toBeNull();
    expect(screen.queryByTestId('strength-now-rest-longer')).toBeNull();
    expect(screen.queryByTestId('strength-now-rest-shorter')).toBeNull();
  });

  vaultIt('opens the editor from Done for a set with no value, and from the text', () => {
    mockOpenSheet.mockReturnValue(Promise.resolve());
    strength.getLiveStrengthSession.mockReturnValue(
      session([exercise('Bench Press', [{ warmUp: false, done: false, needsValue: true }])])
    );
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-now-done'));
    fireEvent.press(screen.getByTestId('strength-now-text'));

    expect(mockOpenSheet.mock.calls).toEqual([
      ['sheets/strength-set', { exercise: 0, set: 0, field: 'reps', ending: true }],
      ['sheets/strength-set', { exercise: 0, set: 0, field: 'reps' }],
    ]);
    expect(editsSent()).toEqual([]);
  });

  vaultIt('names the group before a grouped lift', () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([
        exercise('Bench Press', [set(20, 40)], { groupNo: 1 }),
        exercise('Curl', [set(10, 15)], { groupNo: 1 }),
      ])
    );
    renderRecorder();

    expect(screen.getByTestId('strength-now-caption').props.children).toBe(
      'strength.nowBar.grouped:strength.recorder.superset,strength.nowBar.setOf:Bench Press,1,1'
    );
  });

  vaultIt('announces the start and the end of a rest once each', async () => {
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});
    strength.getLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
    renderRecorder();
    answerNextEditWith(resting(NOW, 30));
    answerNextEditWith(BENCH_AND_ROW);
    mockOpenSheet.mockResolvedValueOnce({ kind: 'selected', value: 8 });

    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-now-done'));
    });
    act(() => jest.advanceTimersByTime(45_000));
    fireEvent.press(screen.getByTestId('strength-rest-start'));

    expect(announce.mock.calls.map(([message]) => message)).toEqual([
      'strength.nowBar.restNext:Bench Press,2',
      'strength.nowBar.restOver',
    ]);
    announce.mockRestore();
  });

  vaultIt('gives the rest countdown its own width at font scale 2, clear of the next set', () => {
    const scale = jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(2);
    strength.getLiveStrengthSession.mockReturnValue(resting(NOW - 30, 90));
    renderRecorder();

    const row = within(screen.getByTestId('strength-now-row'));
    expect(screen.getByTestId('strength-now-caption')).toBeTruthy();
    expect(row.queryByTestId('strength-now-caption')).toBeNull();
    expect(row.getByTestId('strength-rest-elapsed')).toBeTruthy();
    expect(
      StyleSheet.flatten(row.getByTestId('strength-now-figure-column').props.style).flexShrink
    ).toBe(0);
    expect(row.getByTestId('strength-rest-start')).toBeTruthy();
    expect(screen.queryByText('strength.nowBar.startSet')).toBeNull();
    scale.mockRestore();
  });

  vaultIt('keeps the slot at 80 dp in every phase at a font scale of 1 and 2', () => {
    const phases = [
      BENCH_AND_ROW,
      resting(NOW, 90),
      session([exercise('Bench Press', [set(20, 40, true)])], { currentExercise: undefined }),
      session([], { currentExercise: undefined }),
    ];
    for (const fontScale of [1, 2]) {
      const scale = jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(fontScale);
      for (const phase of phases) {
        strength.getLiveStrengthSession.mockReturnValue(phase);
        const view = renderRecorder();
        expect(StyleSheet.flatten(screen.getByTestId('strength-now-bar').props.style).height).toBe(
          80
        );
        view.unmount();
      }
      scale.mockRestore();
    }
  });
});

describe('saving the review', () => {
  const entry = { id: 'r-1' };

  async function saveReview() {
    const view = renderRecorder();
    finishUnticked();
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
    strength.getLiveStrengthSession.mockReturnValue(ONE_TICKED);
    engineStops(ONE_TICKED);
  });

  it('finishes the session through the engine under the signed-in athlete, not the manual form', async () => {
    mockFinishSession.mockResolvedValue({ kind: 'saved', entry, kept: null, upload: null });
    mockSavedNoticeKey.mockReturnValue(null);

    const view = await saveReview();

    expect(mockFinishSession).toHaveBeenCalledWith({
      name: 'Leg day',
      rpe: null,
      ownerId: 'i42',
      saveAsWorkout: false,
    });
    expect(screen.queryByTestId('review-form')).toBeNull();
    expect(mockRequestSyncRefresh).toHaveBeenCalledTimes(1);
    expect(mockShowNotice).not.toHaveBeenCalled();
    expect(mockReturnTo).toHaveBeenCalledWith('/');
    view.unmount();
    expect(strength.discardLiveStrengthSession).not.toHaveBeenCalled();
  });

  it('saves the session as a workout only once the save-as-workout switch is turned on', async () => {
    mockFinishSession.mockResolvedValue({ kind: 'saved', entry, kept: null, upload: null });
    mockSavedNoticeKey.mockReturnValue(null);

    const view = renderRecorder();
    finishUnticked();
    fireEvent.changeText(screen.getByTestId('strength-review-name'), 'Leg day');
    fireEvent.press(screen.getByTestId('strength-review-save-as-workout'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-review-save'));
    });

    expect(mockFinishSession).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Leg day', saveAsWorkout: true })
    );
    view.unmount();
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

describe('finishing', () => {
  it('Finish with unticked sets asks first, and Keep going stays on the workout', () => {
    strength.getLiveStrengthSession.mockReturnValue(ONE_TICKED);
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-finish'));

    expect(screen.queryByTestId('strength-review-save')).toBeNull();
    const choice = asked(mockConfirm);
    expect(choice.cancelLabel).toBe('strength.recorder.keepGoing');
    expect(choice.message).toBe(
      [
        'strength.recorder.untickedSet:Bench Press,2',
        'strength.recorder.untickedSet:Bench Press,3',
        'strength.recorder.untickedSet:Bent Over Row,1',
      ].join('\n')
    );
    act(() => choice.onCancel?.());
    expect(editsSent()).toEqual([]);
    expect(screen.getByTestId('strength-set-0-1')).toBeTruthy();
  });

  vaultIt('Keep going scrolls to the lift with the first unticked set', () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    strength.getLiveStrengthSession.mockReturnValue(
      session(
        [exercise('Bench Press', [set(20, 40, true)]), exercise('Bent Over Row', [set(12, 30)])],
        { currentExercise: undefined }
      )
    );
    renderRecorder();
    fireEvent(screen.getByTestId('strength-set-1-0'), 'layout', {
      nativeEvent: { layout: { y: 300, height: 100 } },
    });

    fireEvent.press(screen.getByTestId('strength-finish'));
    act(() => asked(mockConfirm).onCancel?.());

    expect(scrollTo).toHaveBeenCalledWith({ y: 300, animated: true });
  });

  vaultIt('Keep going from reorder mode leaves it and scrolls once the cards are back', () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    strength.getLiveStrengthSession.mockReturnValue(ONE_TICKED);
    renderRecorder();
    fireEvent.press(screen.getByTestId('strength-header-menu'));
    fireEvent.press(screen.getByTestId('strength-menu-reorder'));
    scrollTo.mockClear();

    fireEvent.press(screen.getByTestId('strength-finish'));
    act(() => asked(mockConfirm).onCancel?.());
    fireEvent(screen.getByTestId('strength-set-0-1'), 'layout', {
      nativeEvent: { layout: { y: 120, height: 100 } },
    });

    expect(screen.queryByTestId('strength-reorder-done')).toBeNull();
    expect(scrollTo).toHaveBeenCalledWith({ y: 120, animated: true });
  });

  vaultIt('names three unticked sets, a warm-up by its kind, then a count', () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([
        exercise('Bench Press', [{ ...set(20, 20), warmUp: true }, set(20, 40, true)]),
        exercise('Curl', [set(10, 15), set(10, 15), set(10, 15), set(10, 15)]),
      ])
    );
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-finish'));

    expect(asked(mockConfirm).message).toBe(
      [
        'strength.recorder.untickedWarmUp:Bench Press',
        'strength.recorder.untickedSet:Curl,1',
        'strength.recorder.untickedSet:Curl,2',
        'strength.recorder.untickedMore:2',
      ].join('\n')
    );
  });

  it('with no working set ticked offers a manual entry, prefilled, and drops the session', () => {
    strength.getLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-finish'));
    const choice = asked(mockChoose);
    expect(choice.cancelLabel).toBe('strength.recorder.keepGoing');
    expect(choice.actions!.map((a) => a.label)).toEqual([
      'strength.recorder.discardWorkout',
      'strength.recorder.logManually',
    ]);
    act(() => choice.actions![1]!.onPress());

    expect(screen.getByTestId('review-form').props.accessibilityHint).toContain(
      'strength.recorder.reviewName'
    );
    expect(strength.discardLiveStrengthSession).toHaveBeenCalledTimes(1);
  });

  vaultIt('with no working set ticked can discard the workout', () => {
    strength.getLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
    renderRecorder();

    fireEvent.press(screen.getByTestId('strength-finish'));
    act(() => asked(mockChoose).actions![0]!.onPress());

    expect(strength.discardLiveStrengthSession).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('strength-start-blank')).toBeTruthy();
  });

  it('a workout the engine reads as stopped opens on the review', () => {
    strength.getLiveStrengthSession.mockReturnValue({ ...ONE_TICKED, endedAt: 1_700_000_500 });

    renderRecorder();

    expect(screen.getByTestId('strength-review-save')).toBeTruthy();
    expect(screen.queryByTestId('strength-set-0-0')).toBeNull();
  });

  vaultIt('the review sums up the workout from the engine read', () => {
    strength.getLiveStrengthSession.mockReturnValue({
      ...ONE_TICKED,
      endedAt: 1_700_002_712,
      volume: 800,
      heartRateAvg: 132,
    });

    renderRecorder();

    expect(screen.getByTestId('strength-review-duration')).toHaveTextContent(/45:12/);
    expect(screen.getByTestId('strength-review-sets')).toHaveTextContent(/1$/);
    expect(screen.getByTestId('strength-review-volume')).toHaveTextContent(
      /strength\.recorder\.weightKg:800/
    );
    expect(screen.getByTestId('strength-review-heart-rate')).toHaveTextContent(/132/);
  });

  vaultIt('leaves out volume and heart rate the workout has none of', () => {
    strength.getLiveStrengthSession.mockReturnValue({ ...ONE_TICKED, endedAt: 1_700_000_500 });

    renderRecorder();

    expect(screen.queryByTestId('strength-review-volume')).toBeNull();
    expect(screen.queryByTestId('strength-review-heart-rate')).toBeNull();
  });
});

describe('a forgotten workout', () => {
  const STALE = 1_700_011_400;
  const forgotten = { ...ONE_TICKED, lastTickAt: STALE - 10_800, staleAfter: STALE };

  beforeEach(() => jest.useFakeTimers({ now: (STALE + 60) * 1000 }));
  afterEach(() => jest.useRealTimers());

  vaultIt('asks on open, and Finish stops it at the last tick and opens the review', () => {
    strength.getLiveStrengthSession.mockReturnValue(forgotten);
    engineStops(forgotten as unknown as FfiLiveStrengthSession);
    renderRecorder();

    const choice = asked(mockChoose);
    expect(choice.title).toMatch(/^strength\.recorder\.forgottenTitle:/);
    expect(choice.cancelLabel).toBe('strength.recorder.keepGoing');
    act(() => choice.actions![1]!.onPress());

    expect(editsSent()).toEqual([{ kind: 'Stop', flag: true }]);
    expect(screen.getByTestId('strength-review-save')).toBeTruthy();
  });

  vaultIt('Keep going leaves it running and Discard drops it', () => {
    strength.getLiveStrengthSession.mockReturnValue(forgotten);
    renderRecorder();

    act(() => asked(mockChoose).onCancel?.());
    expect(editsSent()).toEqual([]);
    expect(screen.getByTestId('strength-set-0-0')).toBeTruthy();

    act(() => asked(mockChoose).actions![0]!.onPress());
    expect(strength.discardLiveStrengthSession).toHaveBeenCalledTimes(1);
  });

  vaultIt('asks when the app comes back to the front past that time, once', () => {
    const listen = jest.spyOn(AppState, 'addEventListener');
    strength.getLiveStrengthSession.mockReturnValue({ ...forgotten, staleAfter: STALE + 120 });
    renderRecorder();
    expect(mockChoose).not.toHaveBeenCalled();

    const listeners = listen.mock.calls.map(([, run]) => run as (state: string) => void);
    jest.setSystemTime((STALE + 180) * 1000);
    act(() => listeners.forEach((run) => run('active')));
    act(() => listeners.forEach((run) => run('active')));

    expect(mockChoose).toHaveBeenCalledTimes(1);
  });

  vaultIt('does not ask before the time the engine gives', () => {
    strength.getLiveStrengthSession.mockReturnValue({ ...forgotten, staleAfter: STALE + 120 });

    renderRecorder();

    expect(mockChoose).not.toHaveBeenCalled();
  });

  vaultIt('with nothing ticked offers the manual entry instead of a finish time', () => {
    strength.getLiveStrengthSession.mockReturnValue({ ...BENCH_AND_ROW, staleAfter: STALE });

    renderRecorder();

    expect(asked(mockChoose).actions!.map((a) => a.label)).toEqual([
      'strength.recorder.discardWorkout',
      'strength.recorder.logManually',
    ]);
  });
});

/**
 * The sheet a picked strength file opens. Nothing is chosen beforehand, a saved workout uploads
 * nothing, a finished session is stored once and uploaded unless the engine keeps it on the
 * device, and a refusal stores and uploads nothing.
 */
describe('the import sheet', () => {
  const { recordings } = jest.requireMock('veloqrs') as {
    recordings: Record<string, jest.Mock>;
  };

  const START = 1_700_000_000;

  function preview(extra: Record<string, unknown> = {}) {
    return {
      kind: 'read',
      preview: {
        start: START,
        needsLength: false,
        exerciseCount: 1,
        setCount: 3,
        exerciseNames: ['Bench Press'],
        unmatched: [],
        leftOutSetCount: 0,
        isPlan: false,
        ...extra,
      },
    };
  }

  const ENTRY = {
    id: 'strength-import-ab',
    kind: 'fit',
    fitPath: 'recordings/a.fit',
    activityType: 'WeightTraining',
    name: 'Press',
    startTime: START * 1000,
    durationSeconds: 1800,
    distanceMeters: 0,
    createdAt: START * 1000,
    uploadStatus: 'pending',
    retryCount: 0,
    uploads: [],
  };

  const press = async (testID: string) => {
    await act(async () => {
      fireEvent.press(screen.getByTestId(testID));
    });
  };

  const confirmButton = () => screen.getByTestId('strength-import-confirm');

  beforeEach(() => {
    jest.clearAllMocks();
    strength.readStrengthDocument.mockReturnValue(preview());
    strength.importStrengthWorkout.mockReturnValue({ kind: 'saved', workoutId: 'w1' });
    recordings.importStrengthRecording.mockReturnValue({ kind: 'imported', entry: ENTRY });
    recordings.recordingDestination.mockReturnValue(null);
    mockSavedNoticeKey.mockReturnValue('recording.savedLocally');
    mockSheetInput.mockReturnValue({ fileName: 'Press.csv', data: new ArrayBuffer(2) });
    mockUpload.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });
  });

  it('keeps Import off until a choice is made, then imports a workout and uploads nothing', async () => {
    render(<StrengthImportSheet />);

    expect(screen.getByText('Bench Press')).toBeTruthy();
    expect(confirmButton()).toBeDisabled();
    await press('strength-import-confirm');
    expect(strength.importStrengthWorkout).not.toHaveBeenCalled();

    await press('strength-import-workout');
    await press('strength-import-confirm');

    expect(strength.importStrengthWorkout).toHaveBeenCalledTimes(1);
    expect(recordings.importStrengthRecording).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockResolve).toHaveBeenCalledWith(true);
  });

  it('imports a finished session once and uploads it', async () => {
    render(<StrengthImportSheet />);

    await press('strength-import-finished');
    expect(screen.getByText('strengthImport.willUpload')).toBeTruthy();
    await press('strength-import-confirm');

    expect(recordings.importStrengthRecording).toHaveBeenCalledTimes(1);
    expect(recordings.importStrengthRecording.mock.calls[0]![0]).toMatchObject({
      fileName: 'Press.csv',
      keepOnDevice: false,
    });
    expect(mockUpload).toHaveBeenCalledWith(ENTRY.id);
    expect(strength.importStrengthWorkout).not.toHaveBeenCalled();
    expect(mockResolve).toHaveBeenCalledWith(true);
  });

  it('keeps a finished session on the device with auto-upload off and says so', async () => {
    recordings.recordingDestination.mockReturnValue('autoUploadOff');
    render(<StrengthImportSheet />);

    await press('strength-import-finished');
    expect(screen.getByText('strengthImport.willKeep')).toBeTruthy();
    await press('strength-import-confirm');

    expect(recordings.importStrengthRecording.mock.calls[0]![0]).toMatchObject({
      keepOnDevice: true,
    });
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockShowNotice).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'recording.savedLocally' })
    );
  });

  it('asks for the start and the length of a file with no start, and waits for both', async () => {
    strength.readStrengthDocument.mockReturnValue(preview({ start: undefined, needsLength: true }));
    render(<StrengthImportSheet />);

    await press('strength-import-finished');
    expect(confirmButton()).toBeDisabled();
    fireEvent.changeText(screen.getByTestId('strength-import-date'), '2023-05-04');
    fireEvent.changeText(screen.getByTestId('strength-import-time'), '18:30');
    expect(confirmButton()).toBeDisabled();
    await press('strength-import-confirm');
    expect(recordings.importStrengthRecording).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByTestId('strength-import-length'), '45');
    await press('strength-import-confirm');

    expect(recordings.importStrengthRecording.mock.calls[0]![0]).toMatchObject({
      start: new Date(2023, 4, 4, 18, 30).getTime() / 1000,
      lengthSecs: 2700,
    });
  });

  it('asks for the length alone of a file with a start and no times', async () => {
    strength.readStrengthDocument.mockReturnValue(preview({ needsLength: true }));
    render(<StrengthImportSheet />);

    await press('strength-import-finished');
    expect(screen.queryByTestId('strength-import-date')).toBeNull();
    expect(confirmButton()).toBeDisabled();

    fireEvent.changeText(screen.getByTestId('strength-import-length'), '30');
    await press('strength-import-confirm');
    expect(recordings.importStrengthRecording.mock.calls[0]![0]).toMatchObject({
      lengthSecs: 1800,
    });
  });

  it('links to the activity that already holds the session and uploads nothing', async () => {
    recordings.importStrengthRecording.mockReturnValue({ kind: 'alreadyHeld', activityId: 'a7' });
    render(<StrengthImportSheet />);

    await press('strength-import-finished');
    await press('strength-import-confirm');

    expect(screen.getByText('strengthImport.alreadyHeld')).toBeTruthy();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockResolve).not.toHaveBeenCalled();
    await press('strength-import-open');
    expect(mockNavigate).toHaveBeenCalledWith('/activity/a7');
  });

  it('says why a file is refused, with its row, and offers no choice', () => {
    strength.readStrengthDocument.mockReturnValue({
      kind: 'refused',
      refusal: { reason: 'unknownExercise', row: 4 },
    });
    render(<StrengthImportSheet />);

    expect(screen.getByText('strengthImport.refused.unknownExercise:4')).toBeTruthy();
    expect(screen.queryByTestId('strength-import-workout')).toBeNull();
    expect(screen.queryByTestId('strength-import-confirm')).toBeNull();
  });

  const UNMATCHED = [
    { name: 'Hammer Thing', hits: [{ category: 7, name: 3, label: 'Hammer Curl' }] },
    { name: 'Sled Drag', hits: [] },
  ];

  function unmatchedPreview(extra: Record<string, unknown> = {}) {
    return preview({
      exerciseCount: 2,
      exerciseNames: ['Hammer Thing', 'Sled Drag'],
      unmatched: UNMATCHED,
      ...extra,
    });
  }

  const PICKED = { category: 28, name: 9, displayName: 'Sled Push', labelKey: 'sled_push' };

  const CHOICES = [
    { name: 'Hammer Thing', category: 7, exerciseName: 3 },
    { name: 'Sled Drag', category: 28, exerciseName: 9 },
  ];

  it('keeps Import off until each unmatched name has an exercise, then passes both pairs', async () => {
    strength.readStrengthDocument.mockReturnValue(unmatchedPreview());
    mockOpenSheet.mockResolvedValue({ kind: 'selected', value: PICKED });
    render(<StrengthImportSheet />);

    await press('strength-import-workout');
    expect(confirmButton()).toBeDisabled();
    await press('strength-import-hit-0-0');
    expect(confirmButton()).toBeDisabled();

    await press('strength-import-other-1');
    expect(mockOpenSheet).toHaveBeenCalledWith(
      'sheets/exercise-picker',
      expect.objectContaining({ gender: 'male' })
    );
    expect(screen.getByText('Sled Push')).toBeTruthy();
    await press('strength-import-confirm');

    expect(strength.importStrengthWorkout).toHaveBeenCalledWith(
      expect.any(ArrayBuffer),
      'Press.csv',
      expect.any(Number),
      CHOICES
    );
  });

  it('passes the choices to a finished session, and shows a refusal without uploading', async () => {
    strength.readStrengthDocument.mockReturnValue(unmatchedPreview());
    mockOpenSheet.mockResolvedValue({ kind: 'selected', value: PICKED });
    recordings.importStrengthRecording.mockReturnValue({
      kind: 'refused',
      refusal: { reason: 'unknownExercise', row: 2 },
    });
    render(<StrengthImportSheet />);

    await press('strength-import-finished');
    await press('strength-import-hit-0-0');
    await press('strength-import-other-1');
    await press('strength-import-confirm');

    expect(recordings.importStrengthRecording.mock.calls[0]![0]).toMatchObject({
      choices: CHOICES,
    });
    expect(screen.getByText('strengthImport.refused.unknownExercise:2')).toBeTruthy();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('leaves a name unchosen when the picker is dismissed', async () => {
    strength.readStrengthDocument.mockReturnValue(unmatchedPreview());
    mockOpenSheet.mockResolvedValue({ kind: 'cancelled' });
    render(<StrengthImportSheet />);

    await press('strength-import-workout');
    await press('strength-import-hit-0-0');
    await press('strength-import-other-1');

    expect(confirmButton()).toBeDisabled();
  });

  it('offers a plan no choice and imports it as a saved workout', async () => {
    strength.readStrengthDocument.mockReturnValue(preview({ isPlan: true, start: undefined }));
    render(<StrengthImportSheet />);

    expect(screen.getByText('strengthImport.planSaved')).toBeTruthy();
    expect(screen.queryByTestId('strength-import-workout')).toBeNull();
    expect(screen.queryByTestId('strength-import-finished')).toBeNull();
    await press('strength-import-confirm');

    expect(strength.importStrengthWorkout).toHaveBeenCalledTimes(1);
    expect(recordings.importStrengthRecording).not.toHaveBeenCalled();
    expect(mockResolve).toHaveBeenCalledWith(true);
  });

  vaultIt('keeps a plan Import off until each unmatched name has an exercise', async () => {
    strength.readStrengthDocument.mockReturnValue(unmatchedPreview({ isPlan: true }));
    mockOpenSheet.mockResolvedValue({ kind: 'selected', value: PICKED });
    render(<StrengthImportSheet />);

    await press('strength-import-hit-0-0');
    expect(confirmButton()).toBeDisabled();
    await press('strength-import-other-1');
    expect(confirmButton()).toBeEnabled();
  });

  vaultIt('says a recorded activity file is not a workout and offers no import', () => {
    strength.readStrengthDocument.mockReturnValue({
      kind: 'refused',
      refusal: { reason: 'activityFile' },
    });
    render(<StrengthImportSheet />);

    expect(screen.getByText('strengthImport.refused.activityFile')).toBeTruthy();
    expect(screen.queryByTestId('strength-import-confirm')).toBeNull();
    expect(strength.importStrengthWorkout).not.toHaveBeenCalled();
  });

  it('shows no matching step and no left-out line for a file with nothing to say', () => {
    render(<StrengthImportSheet />);

    expect(screen.queryByTestId('strength-import-unmatched')).toBeNull();
    expect(screen.queryByTestId('strength-import-left-out')).toBeNull();
  });

  it('says how many sets carried something that is not kept', () => {
    strength.readStrengthDocument.mockReturnValue(preview({ leftOutSetCount: 2 }));
    render(<StrengthImportSheet />);

    expect(screen.getByText('strengthImport.leftOut:2')).toBeTruthy();
  });
});
