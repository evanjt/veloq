/**
 * Scenario: recording a strength session on the phone, from the start screen to the finish.
 * Expected behaviour: the screen holds none of the session. Each tap sends one edit to the
 * engine's live session and the screen draws the session the engine answers with, so a change
 * the engine carries down a run of sets, or a group it makes, appears as the engine returned it.
 */

import React from 'react';
import { AppState, Dimensions, PermissionsAndroid, Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import {
  FfiFocusPhase,
  FfiUploadOutcome,
  FfiWatchAction,
  FfiWatchLinkPhase,
  FfiWatchStage,
  type FfiFocusState,
  type FfiLiveStrengthSession,
  type FfiStrengthStartData,
  type FfiWatchLinkFacts,
  type FfiWatchStatus,
} from 'veloqrs';

import { StrengthImportSheet } from '@/features/recording/components/StrengthImportSheet';
import { StrengthWatchSheet } from '@/features/recording/components/StrengthWatchSheet';
import {
  getStrengthWatchHistory,
  getStrengthWatchView,
  followStrengthWatch,
  getWatchTest,
  holdWatchLink,
  restartWatchLink,
  runWatchTest,
  sendPlanNow,
  stopStrengthWatch,
  strengthWatchChanged,
} from '@/features/recording/lib/strengthWatch';
import { StrengthRecorder } from '@/features/recording/components/StrengthRecorder';
import { followLiveLiftOnWatch } from '@/features/recording/lib/liftWatch';
import { colors } from '@/theme';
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

// The engine's change channels: a test announces a change the way the engine would.
const mockChannels = new Map<string, Set<() => void>>();
jest.mock('@/shared/native/engine', () => ({
  ...jest.requireActual('@/shared/native/engine'),
  getEngine: () => ({
    ready: true,
    subscribe: (event: string, listener: () => void) => {
      const listeners = mockChannels.get(event) ?? new Set<() => void>();
      mockChannels.set(event, listeners);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  }),
}));

// The lift's notification, so a test reads what was posted and how often it was taken down.
const mockUpdateStrengthNotification = jest.fn();
const mockClearRecordingNotification = jest.fn();
jest.mock('@/features/recording/lib/recordingNotification', () => ({
  ...jest.requireActual('@/features/recording/lib/recordingNotification'),
  updateStrengthNotification: (...args: unknown[]) => mockUpdateStrengthNotification(...args),
  clearRecordingNotification: () => mockClearRecordingNotification(),
  holdStrengthNotification: (...args: unknown[]) => mockHoldStrengthNotification(...args),
}));

const mockPickDocument = jest.fn();
const mockHoldStrengthNotification = jest.fn();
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
  const { Pressable, Text, View } = require('react-native');
  return {
    MenuPopup: ({
      visible,
      title,
      entries,
      onDismiss,
      closeOnSelect,
      children,
    }: {
      visible: boolean;
      title?: string;
      entries: { key: string; testID: string; onPress: () => void }[];
      onDismiss: () => void;
      closeOnSelect: boolean;
      children: React.ReactNode;
    }) => (
      <View>
        {children}
        {visible && title ? <Text>{title}</Text> : null}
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

jest.mock('@/features/recording/components/RpeSlider', () => {
  const { View } = require('react-native');
  return { RpeSlider: () => <View testID="review-rpe" /> };
});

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

// The link to a Garmin watch, as Garmin Connect would carry it: a test sends what the watch
// sends, and reads what the phone sent it. A start while the link is up keeps it up and says
// nothing, as the link does once it no longer reopens at each start. With `hold` set, each send
// waits until the test settles it from `held`, oldest first.
interface HeldSend {
  message: Record<string, unknown>;
  settle: (result: string) => void;
}
const mockWatch: {
  present: boolean;
  results: string[];
  sent: Record<string, unknown>[];
  hold: boolean;
  held: HeldSend[];
  onMessage?: ((message: Record<string, unknown>) => void) | undefined;
  onState?: ((state: string, detail: Record<string, unknown>) => void) | undefined;
  known: string[];
  watchName: string | null;
  /** How many times the phone closed the link, so a test reads whether a screen closed it. */
  stops: number;
  /** The delays the screen asked the next link retry in. */
  retryAsked: number[];
  retryCancels: number;
  onRetry: undefined | (() => void);
  /** Whether Android kept the link held through the lock when it started. */
  heldLocked: boolean;
} = {
  present: true,
  heldLocked: true,
  results: [],
  sent: [],
  hold: false,
  held: [],
  known: [],
  watchName: 'Test watch',
  stops: 0,
  retryAsked: [],
  retryCancels: 0,
  onRetry: undefined,
};
jest.mock('@/shared/native/garminWatch', () => ({
  askWatchRetry: (delayMs: number) => {
    mockWatch.retryAsked.push(delayMs);
  },
  cancelWatchRetry: () => {
    mockWatch.retryCancels += 1;
  },
  addWatchRetryListener: (listener: () => void) => {
    mockWatch.onRetry = listener;
    return () => {
      mockWatch.onRetry = undefined;
    };
  },
  startWatchLink: () =>
    mockWatch.present
      ? { state: 'connected', heldLocked: mockWatch.heldLocked }
      : { state: 'unavailable', heldLocked: false },
  holdWatchPage: () =>
    mockWatch.present
      ? { state: 'connected', heldLocked: false }
      : { state: 'unavailable', heldLocked: false },
  stopWatchLink: () => {
    mockWatch.stops += 1;
  },
  sendToWatch: (message: Record<string, unknown>) => {
    if (!mockWatch.present) return Promise.resolve('unavailable');
    // The hello that opens each join is the field's to answer, not a plan or place under test.
    if (message.k === 'hello') return Promise.resolve('sent');
    mockWatch.sent.push(message);
    if (mockWatch.hold) {
      return new Promise<string>((settle) => mockWatch.held.push({ message, settle }));
    }
    return Promise.resolve(mockWatch.results.shift() ?? 'sent');
  },
  addWatchMessageListener: (listener: (message: Record<string, unknown>) => void) => {
    mockWatch.onMessage = listener;
    return () => {
      mockWatch.onMessage = undefined;
    };
  },
  addWatchStateListener: (listener: (state: string, detail: Record<string, unknown>) => void) => {
    mockWatch.onState = listener;
    return () => {
      mockWatch.onState = undefined;
    };
  },
  watchStateDetail: () => ({ reason: null, knownWatches: mockWatch.known }),
  readWatchInfo: () =>
    Promise.resolve({ watchName: mockWatch.watchName, installed: {}, versions: {}, unknown: [] }),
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
  side?: string;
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
  unticked: [],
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
          warmUp: found.warmUp,
        }
      : undefined,
    restStartedAt: resting ? next!.restStartedAt : undefined,
    restSecs: resting ? (next as unknown as { restSecs?: number }).restSecs : undefined,
    restEndsAt:
      resting && (next as unknown as { restSecs?: number }).restSecs != null
        ? next!.restStartedAt! + (next as unknown as { restSecs: number }).restSecs
        : undefined,
    sessionVolumes: [],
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

  it('starts from the planned workout, sending each step length beside its text', () => {
    mockReadPlannedWorkout.mockReturnValue({
      name: 'Upper day',
      lines: [
        { kind: 'work', text: 'Bench 18.5kg per hand 12/10/8', durationSeconds: 360 },
        { kind: 'rest', text: '', durationSeconds: 90 },
        { kind: 'work', text: 'Plank', durationSeconds: 60 },
      ],
    });
    strength.startLiveStrengthSessionFromPlan.mockReturnValue(BENCH_AND_ROW);
    render(<StrengthRecorder activityType="WeightTraining" pairedEventId={7} />);

    expect(mockReadPlannedWorkout).toHaveBeenCalledWith(7);
    fireEvent.press(screen.getByTestId('strength-start-plan'));

    expect(strength.startLiveStrengthSessionFromPlan).toHaveBeenCalledWith(
      [
        { text: 'Bench 18.5kg per hand 12/10/8', seconds: 360 },
        { text: '', seconds: 90 },
        { text: 'Plank', seconds: 60 },
      ],
      7,
      undefined,
      expect.any(Number)
    );
    expect(screen.getByTestId('strength-set-0-0')).toBeTruthy();
  });

  it('keeps the week plan line with the session it starts, and joins it on the finish', () => {
    mockReadPlannedWorkout.mockReturnValue({
      name: 'Upper day',
      lines: [{ kind: 'work', text: 'Plank', durationSeconds: 60 }],
    });
    strength.startLiveStrengthSessionFromPlan.mockReturnValue(BENCH_AND_ROW);
    render(<StrengthRecorder activityType="WeightTraining" pairedEventId={7} lineId="plan-1" />);

    fireEvent.press(screen.getByTestId('strength-start-plan'));

    expect(strength.startLiveStrengthSessionFromPlan).toHaveBeenCalledWith(
      [{ text: 'Plank', seconds: 60 }],
      7,
      'plan-1',
      expect.any(Number)
    );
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

  it('makes a tapped set number or exercise title the one in hand, marked selected', () => {
    const three = session([
      exercise('Bench Press', [set(10, 40), set(10, 40)]),
      exercise('Bent Over Row', [set(12, 30), set(12, 30)]),
    ]);
    strength.getLiveStrengthSession.mockReturnValue(three);
    renderRecorder();
    answerNextEditWith(three);
    answerNextEditWith(three);

    fireEvent.press(screen.getByTestId('strength-set-1-1-chip'));
    fireEvent.press(screen.getByTestId('strength-exercise-1-title'));

    expect(editsSent()).toEqual([
      { kind: 'Focus', exercise: 1, set: 1 },
      { kind: 'Focus', exercise: 1, set: 0 },
    ]);
    expect(screen.getByTestId('strength-set-0-0').props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId('strength-set-0-1').props.accessibilityState.selected).toBe(false);
  });

  it('adds a copy of a set below it when plus is tapped', () => {
    renderRecorder();
    answerNextEditWith(
      session([
        exercise('Bench Press', [set(20, 40), set(20, 40), set(20, 40), set(10, 40)]),
        exercise('Bent Over Row', [set(12, 30)]),
      ])
    );

    fireEvent(screen.getByTestId('strength-set-0-1-chip'), 'longPress');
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

    fireEvent(screen.getByTestId('strength-set-0-1-chip'), 'longPress');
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

  it('ticks a set from a VoiceOver double tap on the row, where iOS delivers it', async () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([exercise('Bench Press', [set(20, 40)])])
    );
    renderRecorder();
    mockOpenSheet.mockResolvedValueOnce(true);

    await act(async () => {
      await fireEvent(screen.getByTestId('strength-set-0-0'), 'accessibilityTap');
    });

    expect(mockOpenSheet).toHaveBeenCalledWith('sheets/strength-set', {
      exercise: 0,
      set: 0,
      field: 'reps',
      ending: true,
    });
    expect(editsSent()).toEqual([]);
  });

  it('declares activate on Android, and it runs the same tick', async () => {
    const original = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    try {
      strength.getLiveStrengthSession.mockReturnValue(
        session([exercise('Bench Press', [set(20, 40)])])
      );
      renderRecorder();
      mockOpenSheet.mockResolvedValueOnce(true);
      const row = screen.getByTestId('strength-set-0-0');
      expect(row.props.accessibilityActions.map((a: { name: string }) => a.name)).toEqual([
        'editWeight',
        'editReps',
        'setOptions',
        'activate',
      ]);

      await act(async () => {
        row.props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
      });

      expect(mockOpenSheet).toHaveBeenCalledWith('sheets/strength-set', {
        exercise: 0,
        set: 0,
        field: 'reps',
        ending: true,
      });
    } finally {
      Object.defineProperty(Platform, 'OS', { value: original, configurable: true });
    }
  });

  it('names a warm-up as a warm-up and a working set by its own number, on the row, menu and tick', () => {
    const warmUp = { ...set(10, 20), warmUp: true };
    strength.getLiveStrengthSession.mockReturnValue(
      session([exercise('Bench Press', [warmUp, set(20, 40)])])
    );
    renderRecorder();

    expect(screen.getByTestId('strength-set-0-0').props.accessibilityLabel).toContain(
      'strength.recorder.warmUpSet'
    );
    expect(screen.getByTestId('strength-set-0-1').props.accessibilityLabel).toContain(
      'strength.recorder.setNumber:1'
    );
    expect(screen.getByTestId('strength-set-0-1').props.accessibilityLabel).not.toContain(
      'strength.recorder.setNumber:2'
    );
    expect(screen.getByTestId('strength-set-0-1-done').props.accessibilityLabel).toBe(
      'strength.recorder.markDone:strength.recorder.setNumber:1'
    );

    fireEvent(screen.getByTestId('strength-set-0-1-chip'), 'longPress');

    expect(
      screen.getByText('strength.recorder.moreOnSet:strength.recorder.setNumber:1')
    ).toBeTruthy();
  });

  it('names a one-sided set with its side', () => {
    const oneArm = session([
      exercise('Single Arm Row', [{ ...set(10, 20), side: 'left' }], { oneSided: true }),
    ]);
    strength.getLiveStrengthSession.mockReturnValue(oneArm);
    renderRecorder();

    expect(screen.getByTestId('strength-set-0-0').props.accessibilityLabel).toContain(
      'strength.recorder.setNameSide:strength.recorder.setNumber:1,strength.recorder.sideLeft'
    );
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

    fireEvent(screen.getByTestId('strength-set-0-2-chip'), 'longPress');
    fireEvent.press(screen.getByTestId('strength-set-0-2-select'));

    expect(editsSent()).toEqual([{ kind: 'Focus', exercise: 0, set: 2 }]);
  });

  it('sets a warm-up and a side from the menu of the set chip of a set', () => {
    const oneArm = session([exercise('Single Arm Row', [set(10, 20)], { oneSided: true })]);
    strength.getLiveStrengthSession.mockReturnValue(oneArm);
    renderRecorder();
    answerNextEditWith(oneArm);
    answerNextEditWith(oneArm);

    fireEvent(screen.getByTestId('strength-set-0-0-chip'), 'longPress');
    fireEvent.press(screen.getByTestId('strength-set-0-0-warm-up'));
    fireEvent(screen.getByTestId('strength-set-0-0-chip'), 'longPress');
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

    fireEvent(screen.getByTestId('strength-set-0-0-chip'), 'longPress');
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

    fireEvent(screen.getByTestId('strength-set-0-0-chip'), 'longPress');
    fireEvent.press(screen.getByTestId('strength-set-0-0-remove'));

    expect(mockMedium).not.toHaveBeenCalled();
    expect(mockShowNotice).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: expect.anything() })
    );
    expect(mockShowNotice).toHaveBeenLastCalledWith(
      expect.objectContaining({ message: 'strength.recorder.refused' })
    );

    answerNextEditWith(BENCH_AND_ROW);
    fireEvent(screen.getByTestId('strength-set-0-1-chip'), 'longPress');
    fireEvent.press(screen.getByTestId('strength-set-0-1-remove'));

    expect(mockMedium).toHaveBeenCalledTimes(1);
    expect(mockShowNotice).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message: 'strength.recorder.setRemoved',
        action: expect.objectContaining({ label: 'common.undo' }),
      })
    );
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

  it('Discard after a tick lives in the header menu, asks first, and discards on confirm', () => {
    strength.getLiveStrengthSession.mockReturnValue(
      session([exercise('Bench Press', [set(20, 40, true), set(20, 40)])])
    );
    renderRecorder();

    expect(screen.queryByTestId('strength-discard')).toBeNull();
    fireEvent.press(screen.getByTestId('strength-header-menu'));
    fireEvent.press(screen.getByTestId('strength-menu-discard'));
    expect(strength.discardLiveStrengthSession).not.toHaveBeenCalled();
    act(() => (mockConfirm.mock.calls[0]![0] as { onConfirm: () => void }).onConfirm());

    expect(strength.discardLiveStrengthSession).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('strength-start-blank')).toBeTruthy();
  });

  it('keeps the header one line tall and whole whatever the sets done, on a narrow window', () => {
    const get = Dimensions.get.bind(Dimensions);
    const spy = jest
      .spyOn(Dimensions, 'get')
      .mockImplementation((dim) => ({ ...get(dim), width: 360, fontScale: 1 }));
    strength.getLiveStrengthSession.mockReturnValue(
      session([exercise('Bench Press', [set(20, 40), set(20, 40)])])
    );
    const view = renderRecorder();
    const before = JSON.stringify(screen.getByTestId('strength-header').props.style);

    strength.getLiveStrengthSession.mockReturnValue(
      session([exercise('Bench Press', [set(20, 40, true), set(20, 40)])])
    );
    view.rerender(<StrengthRecorder activityType="WeightTraining" />);

    expect(screen.getByTestId('strength-header-clock').props.numberOfLines).toBe(1);
    expect(JSON.stringify(screen.getByTestId('strength-header').props.style)).toBe(before);
    expect(screen.queryByTestId('strength-discard')).toBeNull();
    spy.mockRestore();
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

  it('hides the workout under the focus view from screen readers, and reveals it when closed', () => {
    const back = stubHardwareBack();
    strength.getLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
    renderRecorder();
    for (const id of ['strength-now', 'strength-list']) {
      expect(screen.getByTestId(id).props.accessibilityElementsHidden).toBeFalsy();
      expect(screen.getByTestId(id).props.importantForAccessibility).not.toBe(
        'no-hide-descendants'
      );
    }

    fireEvent.press(screen.getByTestId('strength-now-focus'));

    for (const id of ['strength-now', 'strength-list']) {
      const hidden = screen.getByTestId(id, { includeHiddenElements: true });
      expect(hidden.props.accessibilityElementsHidden).toBe(true);
      expect(hidden.props.importantForAccessibility).toBe('no-hide-descendants');
    }

    let handled: unknown;
    act(() => {
      handled = back.press();
    });

    expect(handled).toBe(true);
    for (const id of ['strength-now', 'strength-list']) {
      expect(screen.getByTestId(id).props.accessibilityElementsHidden).toBeFalsy();
      expect(screen.getByTestId(id).props.importantForAccessibility).not.toBe(
        'no-hide-descendants'
      );
    }
    back.restore();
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

  it('the bar names a warm-up as a warm-up, in the set caption and the rest caption', () => {
    const warm = { ...set(10, 20), warmUp: true };
    const lift = [exercise('Bench Press', [warm, set(8, 40)])];
    strength.getLiveStrengthSession.mockReturnValue(session(lift));
    renderRecorder();
    expect(screen.getByTestId('strength-now-caption').props.children).toBe(
      'strength.nowBar.grouped:Bench Press,strength.recorder.warmUp'
    );
    screen.unmount();

    strength.getLiveStrengthSession.mockReturnValue(
      session(lift, { restStartedAt: NOW - 30, restSecs: 90 })
    );
    renderRecorder();
    expect(screen.getByTestId('strength-now-caption').props.children).toBe(
      'strength.nowBar.restNextWarmUp:Bench Press'
    );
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

  it('saves the lift under review through the engine, not the manual form', async () => {
    mockFinishSession.mockResolvedValue({ kind: 'saved', entry, kept: null, upload: null });
    mockSavedNoticeKey.mockReturnValue(null);

    const view = await saveReview();

    expect(mockFinishSession).toHaveBeenCalledWith({
      name: 'Leg day',
      nameTyped: true,
      sessionId: 'live-1',
    });
    expect(screen.queryByTestId('review-form')).toBeNull();
    expect(mockRequestSyncRefresh).toHaveBeenCalledTimes(1);
    expect(mockShowNotice).not.toHaveBeenCalled();
    expect(mockReturnTo).toHaveBeenCalledWith('/');
    view.unmount();
    expect(strength.discardLiveStrengthSession).not.toHaveBeenCalled();
  });

  it('saves the suggested name as not typed when the field is left alone', async () => {
    mockFinishSession.mockResolvedValue({ kind: 'saved', entry, kept: null, upload: null });
    mockSavedNoticeKey.mockReturnValue(null);

    renderRecorder();
    finishUnticked();
    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-review-save'));
    });

    expect(mockFinishSession).toHaveBeenCalledWith(expect.objectContaining({ nameTyped: false }));
  });

  it('keeps the typed name and the open review with the engine, so a lift saved meanwhile takes the name', () => {
    const view = renderRecorder();
    finishUnticked();
    expect(strength.setLiftReviewOpen).toHaveBeenLastCalledWith('live-1');

    fireEvent.changeText(screen.getByTestId('strength-review-name'), 'Leg day');
    expect(strength.keepLiftDraftName).toHaveBeenLastCalledWith('live-1', 'Leg day');

    view.unmount();
    expect(strength.setLiftReviewOpen).toHaveBeenLastCalledWith(null);
  });

  it('offers no effort control and no save-as-workout switch on the lift review', () => {
    const view = renderRecorder();
    finishUnticked();

    expect(screen.queryByTestId('review-rpe')).toBeNull();
    expect(screen.queryByTestId('strength-review-save-as-workout')).toBeNull();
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

  it('a workout the engine reads as stopped opens on the review', () => {
    strength.getLiveStrengthSession.mockReturnValue({ ...ONE_TICKED, endedAt: 1_700_000_500 });

    renderRecorder();

    expect(screen.getByTestId('strength-review-save')).toBeTruthy();
    expect(screen.queryByTestId('strength-set-0-0')).toBeNull();
  });

  it('a lift the watch holds paused draws its own label and a finish button, and no review', () => {
    mockWatch.present = true;
    strength.watchJoin.mockReturnValue([]);
    strength.watchOwed.mockReturnValue([]);
    strength.watchCanUndo.mockReturnValue(false);
    strength.getLiveStrengthSession.mockReturnValue({
      ...ONE_TICKED,
      endedAt: 1_700_000_500,
      watchPausedAt: 1_700_000_500,
      watchFinishOffered: false,
    });

    renderRecorder();

    // The watch is still followed, so its resume reaches the phone.
    expect(mockWatch.onMessage).toBeDefined();
    act(() => stopStrengthWatch());
    mockWatch.present = false;
    expect(screen.getByText('strength.recorder.pausedOnWatch')).toBeTruthy();
    expect(screen.queryByText('strength.recorder.pausedOnWatchOffer')).toBeNull();
    expect(screen.queryByTestId('strength-review-save')).toBeNull();
    // Every set stays in view under the banner.
    expect(screen.getByText('Bench Press')).toBeTruthy();
    expect(screen.getByText('Bent Over Row')).toBeTruthy();
    expect(screen.getAllByTestId(/^strength-paused-set-/)).toHaveLength(4);

    fireEvent.press(screen.getByTestId('strength-paused-finish'));
    expect(screen.getByTestId('strength-review-save')).toBeTruthy();
  });

  it('a paused lift the watch has gone quiet on offers to finish it from the pause', () => {
    strength.getLiveStrengthSession.mockReturnValue({
      ...ONE_TICKED,
      endedAt: 1_700_000_500,
      watchPausedAt: 1_700_000_500,
      watchFinishOffered: true,
    });

    renderRecorder();

    expect(screen.getByText('strength.recorder.pausedOnWatchOffer')).toBeTruthy();
  });

  it('a pause resumed from the phone sends one resume to the engine', () => {
    strength.getLiveStrengthSession.mockReturnValue({
      ...ONE_TICKED,
      endedAt: 1_700_000_500,
      watchPausedAt: 1_700_000_500,
      watchFinishOffered: false,
    });
    strength.editLiveStrengthSession.mockReturnValueOnce({
      session: ONE_TICKED,
      focus: null,
      prefilledDaysAgo: null,
      carriedTo: [],
    });

    renderRecorder();
    fireEvent.press(screen.getByTestId('strength-paused-resume'));

    expect(editsSent()).toEqual([{ kind: 'Resume' }]);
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

describe('the watch', () => {
  const PRESS = { k: 'ev', v: 1, id: 'live-1', q: 1, p: 1, t: 1_700_000_040, e: 0, s: 0, m: 'end' };
  const ACK = '{"k":"ack","v":1,"id":"live-1","q":1}';
  const kinds = () => mockWatch.sent.map((message) => message.k);
  const settle = () => act(async () => {});

  const status = (stage: FfiWatchStage): FfiWatchStatus => ({
    stage,
    action: FfiWatchAction.Nothing,
    fieldOpen: stage === FfiWatchStage.PlanOnWatch,
    planOnWatch: stage === FfiWatchStage.PlanOnWatch,
  });
  const factsAsked = () => strength.watchStatus.mock.calls.at(-1)?.[0] as FfiWatchLinkFacts;

  beforeEach(() => {
    mockWatch.present = true;
    mockWatch.heldLocked = true;
    mockWatch.results = [];
    mockWatch.sent = [];
    mockWatch.known = [];
    mockWatch.watchName = 'Test watch';
    mockWatch.hold = false;
    mockWatch.held = [];
    mockWatch.retryAsked = [];
    mockWatch.retryCancels = 0;
    strength.getLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
    strength.watchJoin.mockReturnValue(['{"k":"plan","rev":1}', '{"k":"place","p":1}']);
    strength.watchOwed.mockReturnValue([]);
    strength.watchCanUndo.mockReturnValue(false);
    // The engine judges the stage; here a delivered plan stands for one the field holds.
    strength.watchStatus.mockImplementation((facts: FfiWatchLinkFacts) =>
      status(facts.deliveredAt == null ? FfiWatchStage.PlanOnItsWay : FfiWatchStage.PlanOnWatch)
    );
  });

  afterEach(() => {
    act(() => stopStrengthWatch());
  });

  it('sends the plan and place at the start, and draws a press on the watch once', async () => {
    renderRecorder();
    await settle();
    expect(kinds()).toEqual(['plan', 'place']);
    expect(
      screen.getByTestId('strength-header-watch-linked', { includeHiddenElements: true })
    ).toBeTruthy();
    const ticked = { session: ONE_TICKED, focus: focusOf(ONE_TICKED), carriedTo: [] };
    strength.watchMessage
      .mockReturnValueOnce({ reply: ACK, outcome: ticked, changed: true })
      .mockReturnValueOnce({ reply: ACK, outcome: ticked, changed: false });

    act(() => mockWatch.onMessage!(PRESS));
    await settle();

    expect(strength.watchMessage).toHaveBeenCalledWith(JSON.stringify(PRESS));
    expect(screen.getByTestId('strength-set-0-0-done').props.accessibilityState.checked).toBe(true);

    act(() => mockWatch.onMessage!(PRESS));
    await settle();

    expect(screen.getByTestId('strength-set-0-0-done').props.accessibilityState.checked).toBe(true);
    expect(screen.getByTestId('strength-header-sets').props.children).toBe(
      'strength.recorder.setsOfTotal:1,4'
    );
    expect(kinds()).toEqual(['plan', 'place', 'ack', 'ack']);
  });

  it('sends the watch what a change on the phone owes it', async () => {
    renderRecorder();
    await settle();
    answerNextEditWith(ONE_TICKED);
    mockOpenSheet.mockResolvedValueOnce({ kind: 'selected', value: 20 });
    strength.watchOwed.mockReturnValueOnce(['{"k":"place","p":2}']);

    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-set-0-0-done'));
    });
    await settle();

    expect(editsSent()).toEqual([{ kind: 'CompleteSet', exercise: 0, set: 0, value: 20 }]);
    expect(mockWatch.sent.at(-1)).toEqual({ k: 'place', p: 2 });
  });

  it('sends the plan again when the watch did not take it, until it does', async () => {
    jest.useFakeTimers();
    mockWatch.results = ['failed'];
    renderRecorder();
    await settle();

    expect(
      screen.getByTestId('strength-header-watch-working', { includeHiddenElements: true })
    ).toBeTruthy();
    expect(kinds()).toEqual(['plan']);

    // The wait is the link's, so a JavaScript timer left frozen by a locked phone changes nothing.
    expect(mockWatch.retryAsked).toEqual([5_000]);
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    await settle();
    expect(kinds()).toEqual(['plan']);

    await act(async () => {
      mockWatch.onRetry!();
    });
    await settle();

    expect(kinds()).toEqual(['plan', 'plan', 'place']);
    expect(
      screen.getByTestId('strength-header-watch-linked', { includeHiddenElements: true })
    ).toBeTruthy();
    jest.useRealTimers();
  });

  it('asks for the waits of 5, 10, 20, 40 and 60 s, and a stop cancels the wait', async () => {
    mockWatch.results = ['failed', 'failed', 'failed', 'failed', 'failed', 'failed'];
    const view = renderRecorder();
    await settle();
    for (let n = 0; n < 5; n += 1) {
      await act(async () => {
        mockWatch.onRetry!();
      });
      await settle();
    }
    expect(mockWatch.retryAsked).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000]);

    const cancels = mockWatch.retryCancels;
    act(() => stopStrengthWatch());
    expect(mockWatch.retryCancels).toBeGreaterThan(cancels);
    view.unmount();
  });

  it('acts on an overdue retry when the app comes back to the front', async () => {
    jest.useFakeTimers({ now: 1_700_000_000_000 });
    const changes: ((state: string) => void)[] = [];
    const subscribe = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        changes.push(listener as (state: string) => void);
        return { remove: () => {} };
      });
    mockWatch.results = ['failed'];
    renderRecorder();
    await settle();
    expect(kinds()).toEqual(['plan']);

    // The phone sat locked past the wait and the link's event has not reached JavaScript.
    jest.setSystemTime(1_700_000_000_000 + 6_000);
    await act(async () => {
      changes.forEach((listener) => listener('active'));
    });
    await settle();

    expect(kinds()).toEqual(['plan', 'plan', 'place']);
    subscribe.mockImplementation(() => ({ remove: () => {} }) as never);
    jest.useRealTimers();
  });

  it('shows no connected mark while the field stays silent, though every send was taken', async () => {
    strength.watchStatus.mockImplementation(() => status(FfiWatchStage.FieldNotOpen));
    renderRecorder();
    await settle();

    expect(kinds()).toEqual(['plan', 'place']);
    expect(
      screen.queryByTestId('strength-header-watch-linked', { includeHiddenElements: true })
    ).toBeNull();
    expect(
      screen.getByTestId('strength-header-watch-setup', { includeHiddenElements: true })
    ).toBeTruthy();
    const facts = factsAsked();
    expect(facts.phase).toBe(FfiWatchLinkPhase.Connected);
    expect(facts.deliveredAt).toEqual(expect.any(Number));
    expect(facts.connectedAt).toEqual(expect.any(Number));
    expect(facts.watchName).toBe('Test watch');
  });

  it('shows the mark with no watch in reach, so there is something to press', async () => {
    strength.watchStatus.mockImplementation(() => status(FfiWatchStage.NoWatch));
    renderRecorder();
    await settle();

    expect(
      screen.getByTestId('strength-header-watch-setup', { includeHiddenElements: true })
    ).toBeTruthy();
  });

  it('draws a link that is starting apart from a lift screen that is not open', async () => {
    strength.watchStatus.mockImplementation(() => status(FfiWatchStage.Starting));
    renderRecorder();
    await settle();

    expect(
      screen.getByTestId('strength-header-watch-working', { includeHiddenElements: true })
    ).toBeTruthy();
    expect(
      screen.queryByTestId('strength-header-watch-setup', { includeHiddenElements: true })
    ).toBeNull();
  });

  it('draws a lift screen open with no lift as linked, since the athlete has nothing to fix', async () => {
    strength.watchStatus.mockImplementation(() => status(FfiWatchStage.OpenNoLift));
    renderRecorder();
    await settle();

    expect(
      screen.getByTestId('strength-header-watch-linked', { includeHiddenElements: true })
    ).toBeTruthy();
  });

  it('tells the engine Garmin Connect is installed when it needs an update, and keeps the reason', async () => {
    strength.watchStatus.mockImplementation((facts: FfiWatchLinkFacts) =>
      status(
        facts.garminConnectInstalled === true
          ? FfiWatchStage.GarminConnectNotAnswering
          : FfiWatchStage.GarminConnectMissing
      )
    );
    renderRecorder();
    await settle();

    act(() => mockWatch.onState!('unavailable', { reason: 'needsUpdate', knownWatches: [] }));
    await settle();

    const facts = factsAsked();
    expect(facts.phase).toBe(FfiWatchLinkPhase.Unavailable);
    expect(facts.garminConnectInstalled).toBe(true);
    expect(
      screen.getByTestId('strength-header-watch-setup', { includeHiddenElements: true })
    ).toBeTruthy();
    expect(getStrengthWatchView().unavailableReason).toBe('needsUpdate');

    act(() => mockWatch.onState!('unavailable', { reason: 'notInstalled', knownWatches: [] }));
    await settle();

    expect(factsAsked().garminConnectInstalled).toBe(false);
    expect(
      screen.queryByTestId('strength-header-watch-setup', { includeHiddenElements: true })
    ).toBeNull();
  });

  it('names the watch Garmin Connect knows while none is in reach', async () => {
    mockWatch.watchName = null;
    renderRecorder();
    await settle();

    act(() => mockWatch.onState!('noWatch', { reason: null, knownWatches: ['Test Forerunner'] }));
    await settle();

    expect(factsAsked().phase).toBe(FfiWatchLinkPhase.NoWatch);
    expect(factsAsked().watchName).toBe('Test Forerunner');

    act(() => mockWatch.onState!('starting', { reason: null, knownWatches: [] }));
    await settle();

    expect(factsAsked().watchName).toBeUndefined();
  });

  it('asks the engine again when the watch speaks, and the mark follows its answer', async () => {
    strength.watchStatus.mockImplementation(() => status(FfiWatchStage.FieldNotOpen));
    renderRecorder();
    await settle();
    expect(
      screen.getByTestId('strength-header-watch-setup', { includeHiddenElements: true })
    ).toBeTruthy();

    strength.watchStatus.mockImplementation(() => status(FfiWatchStage.PlanOnWatch));
    strength.watchMessage.mockReturnValueOnce({ changed: false, owed: false });
    act(() => mockWatch.onMessage!({ k: 'hello', v: 1, app: '1' }));
    await settle();

    expect(
      screen.getByTestId('strength-header-watch-linked', { includeHiddenElements: true })
    ).toBeTruthy();
  });

  it('sends the live plan when a hello leaves it owed', async () => {
    renderRecorder();
    await settle();
    strength.watchMessage.mockReturnValueOnce({ changed: false, owed: true });
    strength.watchOwed.mockReturnValueOnce(['{"k":"plan","rev":2}', '{"k":"place","p":3}']);

    act(() => mockWatch.onMessage!({ k: 'hello', v: 1, app: '1', id: 'live-1', rev: 1 }));
    await settle();

    expect(mockWatch.sent.slice(-2)).toEqual([
      { k: 'plan', rev: 2 },
      { k: 'place', p: 3 },
    ]);
  });

  describe('the watch sheet', () => {
    const answerWith = (stage: FfiWatchStage, action: FfiWatchAction, heardAt?: number) =>
      strength.watchStatus.mockImplementation((): FfiWatchStatus => ({
        ...status(stage),
        action,
        watchName: 'Test watch',
        ...(heardAt == null ? {} : { lastHeardAt: heardAt }),
      }));
    const openSheetFor = async (lift: boolean) => {
      mockSheetInput.mockReturnValue({ lift });
      // The link judges its status on a change it sees, so the stubbed answer is read now.
      act(() => strengthWatchChanged());
      render(<StrengthWatchSheet />);
      await settle();
    };

    it('makes the mark in the lift header a button that opens the sheet', async () => {
      renderRecorder();
      await settle();

      fireEvent.press(screen.getByTestId('strength-header-watch'));

      expect(mockOpenSheet).toHaveBeenCalledWith('sheets/strength-watch', { lift: true });
      expect(mockConfirm).not.toHaveBeenCalled();
    });

    it('puts the same mark on the start screen, opening the sheet for no lift yet', async () => {
      strength.getLiveStrengthSession.mockReturnValue(null);
      renderRecorder();
      await settle();

      fireEvent.press(screen.getByTestId('strength-start-watch'));

      expect(mockOpenSheet).toHaveBeenCalledWith('sheets/strength-watch', { lift: false });
    });

    it('with the lift screen not open says to open Strength, and sends the plan again on the button', async () => {
      renderRecorder();
      await settle();
      answerWith(FfiWatchStage.FieldNotOpen, FfiWatchAction.SendPlanAgain, 1_700_000_000);
      await openSheetFor(true);
      expect(screen.getByTestId('strength-watch-name').props.children).toBe('Test watch');
      expect(screen.getByText('strength.watch.sheet.stage.fieldNotOpen')).toBeTruthy();
      expect(screen.getByTestId('strength-watch-plan').props.children).toBe(
        'strength.watch.sheet.plan.notSent'
      );
      expect(kinds()).toEqual(['plan', 'place']);

      await act(async () => {
        fireEvent.press(screen.getByTestId('strength-watch-action'));
      });
      await settle();

      expect(screen.getByText('strength.watch.sheet.action.sendPlanAgain')).toBeTruthy();
      expect(kinds()).toEqual(['plan', 'place', 'plan', 'place']);
    });

    it('holds the button busy while the send is in flight', async () => {
      renderRecorder();
      await settle();
      answerWith(FfiWatchStage.PlanOnItsWay, FfiWatchAction.SendPlanAgain);
      await openSheetFor(true);
      mockWatch.hold = true;

      await act(async () => {
        fireEvent.press(screen.getByTestId('strength-watch-action'));
      });

      expect(screen.getByTestId('strength-watch-action').props.accessibilityState.busy).toBe(true);
      expect(screen.getByText('strength.watch.sheet.action.sendPlanAgain')).toBeTruthy();
      mockWatch.hold = false;
      await act(async () => {
        mockWatch.held.forEach((held) => held.settle('sent'));
      });
      await settle();
      expect(screen.getByTestId('strength-watch-action').props.accessibilityState.busy).toBeFalsy();
    });

    it('with no watch in reach offers Try again, which restarts the link', async () => {
      renderRecorder();
      await settle();
      answerWith(FfiWatchStage.NoWatch, FfiWatchAction.TryAgain);
      await openSheetFor(true);
      const stopsBefore = mockWatch.stops;

      await act(async () => {
        fireEvent.press(screen.getByTestId('strength-watch-action'));
      });
      await settle();

      expect(screen.getByText('strength.watch.sheet.action.tryAgain')).toBeTruthy();
      expect(mockWatch.stops).toBe(stopsBefore + 1);
    });

    it('with the plan on the watch has no action button and keeps its cells', async () => {
      renderRecorder();
      await settle();
      answerWith(FfiWatchStage.PlanOnWatch, FfiWatchAction.Nothing, 1_700_000_000);
      await openSheetFor(true);

      expect(screen.queryByTestId('strength-watch-action')).toBeNull();
      expect(screen.getByTestId('strength-watch-name')).toBeTruthy();
      expect(screen.getByTestId('strength-watch-state')).toBeTruthy();
      expect(screen.getByTestId('strength-watch-plan').props.children).toBe(
        'strength.watch.sheet.plan.onWatch'
      );
      expect(screen.getByTestId('strength-watch-heard')).toBeTruthy();
    });

    it('reads a dash for a watch not yet heard, and that there is no lift on the start screen', async () => {
      strength.getLiveStrengthSession.mockReturnValue(null);
      renderRecorder();
      await settle();
      answerWith(FfiWatchStage.OpenNoLift, FfiWatchAction.Nothing);
      await openSheetFor(false);

      expect(screen.getByTestId('strength-watch-plan').props.children).toBe(
        'strength.watch.sheet.plan.noLift'
      );
      expect(screen.getByTestId('strength-watch-heard').props.children).toBe('–');
    });

    it('opens the setup page for How to add the screens', async () => {
      renderRecorder();
      await settle();
      answerWith(FfiWatchStage.FieldNotInstalled, FfiWatchAction.HowToAddScreens);
      await openSheetFor(true);

      fireEvent.press(screen.getByTestId('strength-watch-action'));

      expect(mockNavigate).toHaveBeenCalledWith('/garmin-watch');
    });

    it('asks for nearby devices with no dialog in between', async () => {
      const request = jest
        .spyOn(PermissionsAndroid, 'request')
        .mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
      renderRecorder();
      await settle();
      answerWith(FfiWatchStage.NoWatch, FfiWatchAction.AllowNearby);
      await openSheetFor(true);

      await act(async () => {
        fireEvent.press(screen.getByTestId('strength-watch-action'));
      });

      expect(mockConfirm).not.toHaveBeenCalled();
      expect(request).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
      request.mockRestore();
    });

    it('a linked watch without the grant shows no dialog, and the sheet offers Allow nearby devices', async () => {
      const original = Platform.OS;
      const version = Platform.Version;
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
      Object.defineProperty(Platform, 'Version', { value: 34, configurable: true });
      const check = jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
      mockWatch.heldLocked = false;
      try {
        answerWith(FfiWatchStage.PlanOnWatch, FfiWatchAction.AllowNearby);
        renderRecorder();
        await settle();

        expect(mockConfirm).not.toHaveBeenCalled();
        expect(factsAsked().heldLocked).toBe(false);
        expect(factsAsked().nearbyGranted).toBe(false);
        await openSheetFor(true);

        expect(screen.getByText('strength.watch.sheet.action.allowNearby')).toBeTruthy();
        expect(screen.getByTestId('strength-watch-nearby-note')).toBeTruthy();
      } finally {
        check.mockRestore();
        Object.defineProperty(Platform, 'OS', { value: original, configurable: true });
        Object.defineProperty(Platform, 'Version', { value: version, configurable: true });
      }
    });
  });

  it('sends the plan at once when asked, while the next attempt is a minute away', async () => {
    jest.useFakeTimers();
    mockWatch.results = ['failed', 'failed', 'failed', 'failed', 'failed'];
    renderRecorder();
    await settle();
    for (const wait of [5_000, 10_000, 20_000, 40_000]) {
      expect(mockWatch.retryAsked.at(-1)).toBe(wait);
      await act(async () => {
        mockWatch.onRetry!();
      });
      await settle();
    }
    expect(kinds()).toEqual(['plan', 'plan', 'plan', 'plan', 'plan']);

    await act(async () => {
      expect(sendPlanNow()).toBe(true);
    });
    await settle();

    expect(kinds()).toEqual(['plan', 'plan', 'plan', 'plan', 'plan', 'plan', 'place']);
    expect(
      screen.getByTestId('strength-header-watch-linked', { includeHiddenElements: true })
    ).toBeTruthy();
    jest.useRealTimers();
  });

  it('a pause from the watch keeps the link up through a reread, and its resume draws the lift', async () => {
    jest.useFakeTimers();
    mockWatch.stops = 0;
    renderRecorder();
    await settle();
    const paused = {
      ...ONE_TICKED,
      endedAt: 1_700_000_500,
      watchPausedAt: 1_700_000_500,
      watchFinishOffered: false,
    };
    strength.watchMessage.mockReturnValueOnce({
      changed: true,
      outcome: { session: paused, focus: focusOf(paused), carriedTo: [] },
    });
    strength.getLiveStrengthSession.mockReturnValue(paused);

    act(() =>
      mockWatch.onMessage!({ k: 'ev', v: 1, id: 'live-1', q: 2, t: 1_700_000_500, m: 'pause' })
    );
    await settle();

    expect(screen.getByText('strength.recorder.pausedOnWatch')).toBeTruthy();
    expect(mockWatch.stops).toBe(0);
    expect(mockWatch.onMessage).toBeDefined();

    // The paused screen rereads the engine every 30 s. The link has to survive that reread too.
    const reads = strength.getLiveStrengthSession.mock.calls.length;
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    await settle();

    expect(strength.getLiveStrengthSession.mock.calls.length).toBeGreaterThan(reads);
    expect(screen.getByText('strength.recorder.pausedOnWatch')).toBeTruthy();
    expect(mockWatch.stops).toBe(0);
    expect(mockWatch.onMessage).toBeDefined();

    strength.watchMessage.mockReturnValueOnce({
      changed: true,
      outcome: { session: ONE_TICKED, focus: focusOf(ONE_TICKED), carriedTo: [] },
    });
    strength.getLiveStrengthSession.mockReturnValue(ONE_TICKED);
    act(() =>
      mockWatch.onMessage!({ k: 'ev', v: 1, id: 'live-1', q: 3, t: 1_700_000_560, m: 'resume' })
    );
    await settle();

    expect(screen.queryByText('strength.recorder.pausedOnWatch')).toBeNull();
    expect(screen.getByTestId('strength-set-0-0-done').props.accessibilityState.checked).toBe(true);
    jest.useRealTimers();
  });

  it('a stop after a pause from the watch leaves the paused screen for the review', async () => {
    jest.useFakeTimers();
    mockWatch.stops = 0;
    renderRecorder();
    await settle();
    const paused = {
      ...ONE_TICKED,
      endedAt: 1_700_000_500,
      watchPausedAt: 1_700_000_500,
      watchFinishOffered: false,
    };
    strength.watchMessage.mockReturnValueOnce({
      changed: true,
      outcome: { session: paused, focus: focusOf(paused), carriedTo: [] },
    });
    strength.getLiveStrengthSession.mockReturnValue(paused);
    act(() =>
      mockWatch.onMessage!({ k: 'ev', v: 1, id: 'live-1', q: 2, t: 1_700_000_500, m: 'pause' })
    );
    await settle();
    expect(screen.getByText('strength.recorder.pausedOnWatch')).toBeTruthy();

    const { watchPausedAt: _pausedAt, ...stopped } = paused;
    strength.watchMessage.mockReturnValueOnce({
      changed: true,
      outcome: { session: stopped, focus: focusOf(stopped), carriedTo: [] },
    });
    strength.getLiveStrengthSession.mockReturnValue(stopped);
    act(() =>
      mockWatch.onMessage!({ k: 'ev', v: 1, id: 'live-1', q: 3, t: 1_700_000_510, m: 'stop' })
    );
    await settle();

    expect(screen.queryByText('strength.recorder.pausedOnWatch')).toBeNull();
    expect(screen.getByTestId('strength-review-save')).toBeTruthy();
    jest.useRealTimers();
  });

  it('holds the link for the watch page outside a lift and closes it on the last release', () => {
    mockWatch.stops = 0;
    const first = holdWatchLink();
    const second = holdWatchLink();
    expect(first.unavailable).toBeNull();
    expect(getStrengthWatchView().status).not.toBeNull();
    first.release();
    expect(mockWatch.stops).toBe(0);
    second.release();
    second.release();
    expect(mockWatch.stops).toBe(1);
    expect(getStrengthWatchView().status).toBeNull();
  });

  it("leaves a lift's link open when the page holding it leaves", () => {
    mockWatch.stops = 0;
    followStrengthWatch();
    const held = holdWatchLink();
    held.release();
    expect(mockWatch.stops).toBe(0);
    expect(getStrengthWatchView().status).not.toBeNull();
    stopStrengthWatch();
  });

  it('keeps a page hold open when a lift starts under it, then leaves it to the lift', () => {
    mockWatch.stops = 0;
    const held = holdWatchLink();
    followStrengthWatch();
    held.release();
    expect(mockWatch.stops).toBe(0);
    stopStrengthWatch();
  });

  it('keeps the link when a watch message begins a lift under the page hold', () => {
    mockWatch.stops = 0;
    const held = holdWatchLink();
    strength.watchMessage.mockReturnValueOnce({
      changed: true,
      owed: false,
      outcome: { session: ONE_TICKED, focus: focusOf(ONE_TICKED), carriedTo: [] },
    });
    act(() => mockWatch.onMessage!({ k: 'begin', v: 1 }));
    held.release();
    expect(mockWatch.stops).toBe(0);
    expect(getStrengthWatchView().status).not.toBeNull();
    stopStrengthWatch();
    strength.watchMessage.mockReset();
  });

  it('keeps the page hold across a restart, so the last release still closes the link', () => {
    mockWatch.stops = 0;
    const held = holdWatchLink();
    act(() => {
      expect(restartWatchLink()).toBe(true);
    });
    mockWatch.stops = 0;
    held.release();
    expect(mockWatch.stops).toBe(1);
    expect(getStrengthWatchView().status).toBeNull();
  });

  it("ignores the sets screen's hello when testing the lift field", async () => {
    const held = holdWatchLink();
    jest.useFakeTimers();
    const run = runWatchTest();
    await act(async () => {
      await Promise.resolve();
    });
    act(() => mockWatch.onMessage!({ k: 'hello', v: 1, app: '1.1.0', field: 'sets' }));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    await run;
    jest.useRealTimers();
    held.release();
    expect(getWatchTest()).toEqual({ kind: 'silent' });
  });

  it('reports Garmin Connect missing when the link cannot start for the page', () => {
    mockWatch.present = false;
    const held = holdWatchLink();
    expect(held.unavailable).toBe('notInstalled');
    held.release();
  });

  it('keeps the test answer after the link is closed', async () => {
    const held = holdWatchLink();
    const run = runWatchTest();
    await settle();
    act(() => mockWatch.onMessage!({ k: 'hello', v: 1, app: '2.0' }));
    await run;
    held.release();
    expect(getWatchTest()).toEqual(expect.objectContaining({ kind: 'answered', version: '2.0' }));
  });

  it('keeps the last twenty things the link did, and refuses a send or a restart once stopped', async () => {
    renderRecorder();
    await settle();
    // The hello, then the plan and the place.
    expect(getStrengthWatchHistory().slice(-4)).toEqual([
      expect.objectContaining({ kind: 'state', state: 'connected' }),
      expect.objectContaining({ kind: 'send', result: 'sent' }),
      expect.objectContaining({ kind: 'send', result: 'sent' }),
      expect.objectContaining({ kind: 'send', result: 'sent' }),
    ]);
    strength.watchMessage.mockReturnValue({ changed: false, owed: false });

    for (let n = 0; n < 25; n += 1) act(() => mockWatch.onMessage!({ k: 'hr', v: 1 }));
    await settle();

    const kept = getStrengthWatchHistory();
    expect(kept).toHaveLength(20);
    expect(kept.every((entry) => entry.kind === 'heard' && entry.message === 'hr')).toBe(true);
    act(() => {
      expect(restartWatchLink()).toBe(true);
    });
    act(() => stopStrengthWatch());
    expect(sendPlanNow()).toBe(false);
    expect(restartWatchLink()).toBe(false);
    strength.watchMessage.mockReset();
  });

  it('undoes the last press from the watch with one tap and moves the watch back', async () => {
    renderRecorder();
    await settle();
    strength.watchCanUndo.mockReturnValue(true);
    strength.watchMessage.mockReturnValueOnce({
      reply: ACK,
      outcome: { session: ONE_TICKED, focus: focusOf(ONE_TICKED), carriedTo: [] },
      changed: true,
    });
    act(() => mockWatch.onMessage!(PRESS));
    await settle();
    strength.watchUndo.mockReturnValueOnce({
      session: BENCH_AND_ROW,
      focus: focusOf(BENCH_AND_ROW),
      carriedTo: [],
    });
    strength.watchCanUndo.mockReturnValue(false);
    strength.watchOwed.mockReturnValueOnce(['{"k":"place","p":2}']);

    fireEvent.press(screen.getByTestId('strength-undo-watch'));
    await settle();

    expect(screen.getByTestId('strength-set-0-0-done').props.accessibilityState.checked).toBe(
      false
    );
    expect(mockWatch.sent.at(-1)).toEqual({ k: 'place', p: 2 });
    expect(screen.queryByTestId('strength-undo-watch')).toBeNull();
  });

  it('keeps the link up on the start screen, sends the start list and starts the lift a begin names', async () => {
    strength.getLiveStrengthSession.mockReturnValue(null);
    strength.watchJoin.mockReturnValue(['{"k":"starts","entries":[{"i":0,"n":"Bench"}]}']);
    renderRecorder();
    await settle();
    expect(kinds()).toEqual(['starts']);
    expect(screen.getByTestId('strength-start')).toBeTruthy();

    const begun = { session: ONE_TICKED, focus: focusOf(ONE_TICKED), carriedTo: [] };
    strength.watchMessage.mockReturnValueOnce({ reply: ACK, outcome: begun, changed: true });
    strength.watchOwed.mockReturnValueOnce(['{"k":"plan","rev":1}']);
    const BEGIN = { k: 'begin', i: 0 };
    act(() => mockWatch.onMessage!(BEGIN));
    await settle();

    expect(strength.watchMessage).toHaveBeenCalledWith(JSON.stringify(BEGIN));
    expect(screen.getByTestId('strength-header-sets')).toBeTruthy();
    expect(kinds()).toEqual(['starts', 'ack', 'plan']);
  });

  it('lets the link go when the start screen is left with no lift begun', async () => {
    strength.getLiveStrengthSession.mockReturnValue(null);
    strength.watchJoin.mockReturnValue([]);
    const view = renderRecorder();
    await settle();
    expect(mockWatch.onMessage).toBeDefined();

    view.unmount();

    expect(mockWatch.onMessage).toBeUndefined();
  });

  it('draws no watch and sends nothing with no watch link, as on iOS', async () => {
    mockWatch.present = false;
    renderRecorder();
    await settle();
    answerNextEditWith(ONE_TICKED);
    mockOpenSheet.mockResolvedValueOnce({ kind: 'selected', value: 20 });

    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-now-done'));
    });

    expect(
      screen.queryByTestId(/strength-header-watch/, { includeHiddenElements: true })
    ).toBeNull();
    expect(screen.queryByTestId('strength-undo-watch')).toBeNull();
    expect(editsSent()).toHaveLength(1);
    expect(strength.watchJoin).not.toHaveBeenCalled();
    expect(strength.watchOwed).not.toHaveBeenCalled();
  });

  // The link belongs to the lift: it comes back at launch and carries on with no screen open.
  describe('with no lift screen open', () => {
    const TICKED = { session: ONE_TICKED, focus: focusOf(ONE_TICKED), carriedTo: [] };
    const stoppedAt = (running: FfiLiveStrengthSession, endedAt: number, pausedAt?: number) => {
      const paused = pausedAt == null ? {} : { watchPausedAt: pausedAt };
      const next = { ...running, endedAt, ...paused };
      return { session: next, focus: focusOf(next), carriedTo: [] };
    };

    beforeEach(() => {
      mockWatch.stops = 0;
    });

    afterEach(() => strength.watchMessage.mockReset());

    it('follows the watch at launch for a running lift and sends it the plan', async () => {
      act(() => followLiveLiftOnWatch());
      await settle();

      expect(kinds()).toEqual(['plan', 'place']);
      expect(mockWatch.onMessage).toBeDefined();
    });

    it('follows the watch at launch for a lift the watch paused', async () => {
      strength.getLiveStrengthSession.mockReturnValue({
        ...ONE_TICKED,
        endedAt: 1_700_000_500,
        watchPausedAt: 1_700_000_500,
      });

      act(() => followLiveLiftOnWatch());
      await settle();

      expect(mockWatch.onMessage).toBeDefined();
    });

    it('leaves the watch alone at launch with no lift, or one stopped', async () => {
      strength.getLiveStrengthSession.mockReturnValue(null);
      act(() => followLiveLiftOnWatch());
      await settle();
      expect(mockWatch.onMessage).toBeUndefined();

      strength.getLiveStrengthSession.mockReturnValue({ ...ONE_TICKED, endedAt: 1_700_000_500 });
      act(() => followLiveLiftOnWatch());
      await settle();
      expect(mockWatch.onMessage).toBeUndefined();
      expect(mockWatch.sent).toEqual([]);
    });

    it('draws a press on the notification, and a stop ends the link and the notification once', async () => {
      act(() => followLiveLiftOnWatch());
      await settle();
      mockUpdateStrengthNotification.mockClear();
      strength.watchMessage.mockReturnValueOnce({ reply: ACK, outcome: TICKED, changed: true });

      act(() => mockWatch.onMessage!(PRESS));
      await settle();

      expect(mockUpdateStrengthNotification).toHaveBeenCalledTimes(1);
      expect(mockUpdateStrengthNotification.mock.calls[0][0]).toEqual(TICKED.focus);
      expect(mockWatch.sent.at(-1)).toEqual(JSON.parse(ACK));

      mockClearRecordingNotification.mockClear();
      mockHoldStrengthNotification.mockClear();
      strength.watchMessage.mockReturnValueOnce({
        changed: true,
        outcome: stoppedAt(ONE_TICKED, 1_700_000_600),
      });
      act(() =>
        mockWatch.onMessage!({ k: 'ev', v: 1, id: 'live-1', q: 2, t: 1_700_000_600, m: 'stop' })
      );
      await settle();

      expect(mockWatch.stops).toBe(1);
      expect(mockWatch.onMessage).toBeUndefined();
      expect(mockClearRecordingNotification).toHaveBeenCalledTimes(1);
    });

    it('keeps the link and takes down the countdown when a linked browser stops the lift and no screen is open', async () => {
      act(() => followLiveLiftOnWatch());
      await settle();
      mockClearRecordingNotification.mockClear();
      mockHoldStrengthNotification.mockClear();

      strength.getLiveStrengthSession.mockReturnValue({ ...ONE_TICKED, endedAt: 1_700_000_600 });
      act(() => mockChannels.get('strength')?.forEach((listener) => listener()));
      await settle();

      expect(mockWatch.stops).toBe(0);
      expect(mockWatch.onMessage).toBeDefined();
      expect(mockHoldStrengthNotification).toHaveBeenCalledWith('review', expect.any(Number));
    });

    it('keeps the link through a pause from the watch, and takes down only the countdown', async () => {
      act(() => followLiveLiftOnWatch());
      await settle();
      mockClearRecordingNotification.mockClear();
      mockHoldStrengthNotification.mockClear();
      strength.watchMessage.mockReturnValueOnce({
        changed: true,
        outcome: stoppedAt(ONE_TICKED, 1_700_000_500, 1_700_000_500),
      });

      act(() =>
        mockWatch.onMessage!({ k: 'ev', v: 1, id: 'live-1', q: 2, t: 1_700_000_500, m: 'pause' })
      );
      await settle();

      expect(mockWatch.stops).toBe(0);
      expect(mockWatch.onMessage).toBeDefined();
      expect(mockHoldStrengthNotification).toHaveBeenCalledTimes(1);
      expect(mockHoldStrengthNotification).toHaveBeenCalledWith('paused', expect.any(Number));
      expect(mockClearRecordingNotification).not.toHaveBeenCalled();
    });

    it('keeps the link through a Finish on the phone, and takes down only the countdown', async () => {
      strength.getLiveStrengthSession.mockReturnValue(ONE_TICKED);
      engineStops(ONE_TICKED);
      renderRecorder();
      await settle();
      mockClearRecordingNotification.mockClear();
      mockHoldStrengthNotification.mockClear();

      finishUnticked();
      await settle();

      expect(screen.getByTestId('strength-review-save')).toBeTruthy();
      expect(mockWatch.stops).toBe(0);
      expect(mockWatch.onMessage).toBeDefined();
      expect(mockHoldStrengthNotification).toHaveBeenCalledWith('review', expect.any(Number));
      expect(mockClearRecordingNotification).not.toHaveBeenCalled();
    });

    it('keeps the link when the app returns to the front during the review of a lift stopped on the phone', async () => {
      const changes: ((state: string) => void)[] = [];
      const subscribe = jest
        .spyOn(AppState, 'addEventListener')
        .mockImplementation((_type, listener) => {
          changes.push(listener as (state: string) => void);
          return { remove: () => {} };
        });
      strength.getLiveStrengthSession.mockReturnValue(ONE_TICKED);
      engineStops(ONE_TICKED);
      renderRecorder();
      await settle();
      finishUnticked();
      await settle();
      strength.getLiveStrengthSession.mockReturnValue({ ...ONE_TICKED, endedAt: 1_700_000_600 });

      await act(async () => {
        changes.forEach((listener) => listener('active'));
      });
      await settle();

      expect(screen.getByTestId('strength-review-save')).toBeTruthy();
      expect(mockWatch.stops).toBe(0);
      expect(mockWatch.onMessage).toBeDefined();
      subscribe.mockImplementation(() => ({ remove: () => {} }) as never);
    });

    it('ends the link and the notification once on a stop from the watch with the lift screen open', async () => {
      renderRecorder();
      await settle();
      mockClearRecordingNotification.mockClear();
      mockHoldStrengthNotification.mockClear();
      strength.watchMessage.mockReturnValueOnce({
        changed: true,
        outcome: stoppedAt(ONE_TICKED, 1_700_000_600),
      });
      strength.getLiveStrengthSession.mockReturnValue(stoppedAt(ONE_TICKED, 1_700_000_600).session);

      act(() =>
        mockWatch.onMessage!({ k: 'ev', v: 1, id: 'live-1', q: 2, t: 1_700_000_600, m: 'stop' })
      );
      await settle();

      expect(mockWatch.stops).toBe(1);
      expect(mockClearRecordingNotification).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('strength-review-save')).toBeTruthy();
    });
  });

  // One exchange with the watch at a time: what arrives during one is sent after it, in order.
  describe('with one sender', () => {
    const PLAN = '{"k":"plan","rev":1}';
    const PLACE = '{"k":"place","p":1}';
    const STARTS = '{"k":"starts","entries":[]}';
    const plans = () => kinds().filter((kind) => kind === 'plan').length;

    /** Settle every held send, oldest first, with what `result` answers for it. */
    const settleHeld = async (
      result: (message: Record<string, unknown>) => string = () => 'sent'
    ) => {
      for (let next = mockWatch.held.shift(); next; next = mockWatch.held.shift()) {
        const held = next;
        await act(async () => held.settle(result(held.message)));
        await settle();
      }
    };

    /** The engine answers a join with the live lift's plan and place, or the start list. */
    const joinAnswersTheLiveLift = () =>
      strength.watchJoin.mockImplementation(() =>
        strength.getLiveStrengthSession() ? [PLAN, PLACE] : [STARTS]
      );

    afterEach(() => {
      jest.useRealTimers();
      strength.watchMessage.mockReset();
    });

    it('joins a lift begun on the phone after the start list went', async () => {
      strength.getLiveStrengthSession.mockReturnValue(null);
      joinAnswersTheLiveLift();
      strength.startLiveStrengthSession.mockImplementation(() => {
        strength.getLiveStrengthSession.mockReturnValue(BENCH_AND_ROW);
        return BENCH_AND_ROW;
      });
      renderRecorder();
      await settle();
      expect(kinds()).toEqual(['starts']);

      fireEvent.press(screen.getByTestId('strength-start-blank'));
      await settle();

      expect(kinds()).toEqual(['starts', 'plan', 'place']);
    });

    it('sends a lift begun from the watch its plan once', async () => {
      strength.getLiveStrengthSession.mockReturnValue(null);
      joinAnswersTheLiveLift();
      renderRecorder();
      await settle();
      strength.getLiveStrengthSession.mockReturnValue(ONE_TICKED);
      strength.watchMessage.mockReturnValueOnce({
        reply: ACK,
        outcome: { session: ONE_TICKED, focus: focusOf(ONE_TICKED), carriedTo: [] },
        changed: true,
        owed: true,
      });
      strength.watchOwed.mockReturnValueOnce([PLAN, PLACE]);

      act(() => mockWatch.onMessage!({ k: 'begin', i: 0 }));
      await settle();

      expect(screen.getByTestId('strength-header-sets')).toBeTruthy();
      expect(kinds()).toEqual(['starts', 'ack', 'plan', 'place']);
    });

    it('sends the newest place last when the phone changes the lift during a join', async () => {
      mockWatch.hold = true;
      renderRecorder();
      await settle();
      expect(kinds()).toEqual(['plan']);
      strength.watchOwed.mockReturnValueOnce(['{"k":"place","p":2}']);

      act(() => strengthWatchChanged());
      await settle();
      await settleHeld();

      expect(mockWatch.sent).toEqual([
        { k: 'plan', rev: 1 },
        { k: 'place', p: 1 },
        { k: 'place', p: 2 },
      ]);
    });

    it('joins again when a place the watch was owed during a join fails', async () => {
      jest.useFakeTimers();
      mockWatch.hold = true;
      renderRecorder();
      await settle();
      strength.watchOwed.mockReturnValueOnce(['{"k":"place","p":2}']);
      act(() => strengthWatchChanged());
      await settle();

      await settleHeld((message) => (message.p === 2 ? 'failed' : 'sent'));
      await act(async () => {
        mockWatch.onRetry!();
      });
      await settle();
      await settleHeld();

      expect(kinds()).toEqual(['plan', 'place', 'place', 'plan', 'place']);
      expect(
        screen.getByTestId('strength-header-watch-linked', { includeHiddenElements: true })
      ).toBeTruthy();
    });

    it('starts no second plan while one hangs, however often the watch speaks', async () => {
      mockWatch.hold = true;
      renderRecorder();
      await settle();
      await settleHeld(() => 'failed');
      strength.watchMessage.mockReturnValue({ changed: false, owed: false });

      for (let n = 0; n < 10; n += 1) act(() => mockWatch.onMessage!({ k: 'hr', v: 1 }));
      await settle();

      expect(plans()).toBe(2);
      await settleHeld();
      expect(kinds()).toEqual(['plan', 'plan', 'place']);
    });

    it('sends a place owed on an engine change, with no word from the watch', async () => {
      renderRecorder();
      await settle();
      strength.watchOwed.mockReturnValueOnce(['{"k":"place","p":2}']);

      act(() => mockChannels.get('strength')?.forEach((listener) => listener()));
      await settle();

      expect(mockWatch.sent.at(-1)).toEqual({ k: 'place', p: 2 });
      expect(plans()).toBe(1);
    });

    it('sends nothing more for a lift stopped during its join', async () => {
      mockWatch.hold = true;
      renderRecorder();
      await settle();

      act(() => stopStrengthWatch());
      await settleHeld();

      expect(kinds()).toEqual(['plan']);
    });
  });
});
