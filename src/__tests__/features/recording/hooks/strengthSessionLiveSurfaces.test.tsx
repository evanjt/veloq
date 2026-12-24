/**
 * Scenario: a strength session runs on an iPhone with the phone locked.
 * Expected behaviour: the engine's rest end schedules one alert, the lock-screen card shows the rest
 * and its end, ending the rest cancels the alert and ends the card, and a heart rate reading
 * reaches the engine only once the session has begun.
 */
import { Platform } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import {
  FfiFocusPhase,
  FfiWeightUnit,
  type FfiFocusState,
  type FfiLiveStrengthSession,
} from 'veloqrs';

import { useStrengthFocus } from '@/features/recording/hooks/useStrengthFocus';
import { useLiveStrengthSession } from '@/features/recording/hooks/useLiveStrengthSession';
import { endStrengthSurfaces } from '@/features/recording/lib/strengthSurfaces';
import { endStrengthSession } from '@/features/recording/lib/endStrengthSession';
import { useStrengthHeartRate } from '@/features/recording/hooks/useStrengthHeartRate';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { getEngine } from '@/shared/native/engine';

jest.mock('expo-notifications', () => ({
  ...jest.requireActual('expo-notifications'),
  scheduleNotificationAsync: jest.fn().mockResolvedValue('id'),
  cancelScheduledNotificationAsync: jest.fn().mockResolvedValue(undefined),
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));

jest.mock('@/features/recording/lib/recordingNotification', () => ({
  updateStrengthNotification: jest.fn(),
  clearRecordingNotification: jest.fn(),
  holdStrengthNotification: jest.fn(),
}));

jest.mock('@/shared/app/navigation', () => ({ returnToLiveSession: jest.fn() }));

jest.mock('@/features/recording/lib/liveActivity/bridge', () => ({
  isLiveActivitySupported: jest.fn(() => true),
  startNativeLiveActivity: jest.fn(() => 'card'),
  updateNativeLiveActivity: jest.fn(),
  endNativeLiveActivity: jest.fn(),
  endAllNativeLiveActivities: jest.fn(),
  onLiveActivityControl: jest.fn(),
}));

const {
  clearRecordingNotification,
  holdStrengthNotification,
} = require('@/features/recording/lib/recordingNotification');
const { returnToLiveSession } = require('@/shared/app/navigation');
const mockBridge = require('@/features/recording/lib/liveActivity/bridge');
const Notifications = require('expo-notifications');
const { strength } = require('veloqrs');

const REST_ENDS_AT = 1_800_000_090;

const session = {
  startedAt: 1_800_000_000,
  currentExercise: 0,
  exercises: [{ displayName: 'Squat', sets: [] }],
} as unknown as FfiLiveStrengthSession;

function focus(overrides: Partial<FfiFocusState>): FfiFocusState {
  return {
    phase: FfiFocusPhase.Rest,
    current: {
      exerciseCategory: 28,
      exerciseName: 1,
      setNumber: 2,
      setCount: 3,
      reps: 8,
      weightKg: 40,
      displayWeight: 40,
      weightUnit: FfiWeightUnit.Kilogram,
      weightStep: 2.5,
      weightDownKg: 37.5,
      weightUpKg: 42.5,
      warmUp: false,
    },
    restStartedAt: 1_800_000_000,
    restSecs: 90,
    restEndsAt: REST_ENDS_AT,
    ...overrides,
  } as FfiFocusState;
}

function setPhase(): FfiFocusState {
  const { restStartedAt: _a, restSecs: _b, restEndsAt: _c, ...rest } = focus({});
  return { ...rest, phase: FfiFocusPhase.Set } as FfiFocusState;
}

beforeEach(async () => {
  // The card and the alert outlive a screen, so the previous case's are ended here.
  await act(async () => endStrengthSurfaces());
  jest.clearAllMocks();
  jest.useFakeTimers().setSystemTime(1_800_000_010_000);
});
afterEach(() => jest.useRealTimers());
Platform.OS = 'ios';

describe('strength session on the lock screen', () => {
  it('schedules one rest-end alert at the engine rest end', async () => {
    renderHook(() => useStrengthFocus(session, focus({})));
    await act(async () => {});
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    const request = Notifications.scheduleNotificationAsync.mock.calls[0][0];
    expect(request.trigger.date).toEqual(new Date(REST_ENDS_AT * 1000));
  });

  it('shows the rest on the lock-screen card with its end', () => {
    renderHook(() => useStrengthFocus(session, focus({})));
    expect(mockBridge.startNativeLiveActivity).toHaveBeenCalledTimes(1);
    const state = JSON.parse(mockBridge.startNativeLiveActivity.mock.calls[0][1]);
    expect(state).toMatchObject({
      phase: 'rest',
      exercise: 'Squat',
      restEndsAt: REST_ENDS_AT * 1000,
    });
  });

  it('cancels the alert and moves the card to the set when the rest ends', async () => {
    const { rerender } = renderHook(({ f }: { f: FfiFocusState }) => useStrengthFocus(session, f), {
      initialProps: { f: focus({}) },
    });
    await act(async () => {});
    rerender({
      f: setPhase(),
    });
    await act(async () => {});
    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mockBridge.updateNativeLiveActivity.mock.calls[0][0])).toMatchObject({
      phase: 'set',
      restEndsAt: null,
    });
  });

  it('keeps the card and the alert when the screen is left with a workout live', async () => {
    const { unmount } = renderHook(() => useStrengthFocus(session, focus({})));
    await act(async () => {});
    unmount();
    await act(async () => {});
    expect(mockBridge.endNativeLiveActivity).not.toHaveBeenCalled();
    expect(Notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
    expect(clearRecordingNotification).not.toHaveBeenCalled();
  });

  it('ends the card and the alert when the workout is stopped', async () => {
    renderHook(() => useStrengthFocus(session, focus({})));
    const { result } = renderHook(() => useLiveStrengthSession());
    await act(async () => {});
    strength.editLiveStrengthSession.mockReturnValueOnce({
      session: { ...session, endedAt: 1_800_000_010 },
      focus: focus({ endedAt: 1_800_000_010 }),
      carriedTo: [],
    });
    await act(async () => {
      result.current.edit({ kind: 'Stop' });
    });
    expect(mockBridge.endNativeLiveActivity).toHaveBeenCalledTimes(1);
    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);
    // The link stays up through the review, so its service's notification says what it is kept for.
    expect(holdStrengthNotification).toHaveBeenCalledWith('review', 1_800_000_000);
    expect(clearRecordingNotification).not.toHaveBeenCalled();
  });

  it('ends the card and the alert when the workout is discarded', async () => {
    renderHook(() => useStrengthFocus(session, focus({})));
    const { result } = renderHook(() => useLiveStrengthSession());
    await act(async () => {});
    await act(async () => result.current.discard());
    expect(strength.discardLiveStrengthSession).toHaveBeenCalledTimes(1);
    expect(mockBridge.endNativeLiveActivity).toHaveBeenCalledTimes(1);
    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);
    expect(clearRecordingNotification).toHaveBeenCalled();
  });
});

describe('Finish pressed on the lift notification', () => {
  const stopped = { ...session, endedAt: 1_800_000_010 };

  beforeEach(() => {
    strength.getLiveStrengthSession.mockReturnValue(session);
    strength.editLiveStrengthSession.mockReturnValue({
      session: stopped,
      focus: focus({}),
      carriedTo: [],
    });
  });

  it('stops the lift for review and opens the lift screen', () => {
    endStrengthSession(1_800_000_000);

    expect(strength.editLiveStrengthSession).toHaveBeenCalledWith(
      { kind: 'Stop' },
      expect.any(Number)
    );
    expect(holdStrengthNotification).toHaveBeenCalledWith('review', 1_800_000_000);
    expect(returnToLiveSession).toHaveBeenCalledWith('/recording/WeightTraining');
  });

  it('moves a lift screen already open to its review', async () => {
    strength.getLiveFocusState.mockReturnValue(focus({}));
    const { result } = renderHook(() => useLiveStrengthSession());
    await act(async () => {});
    expect(result.current.session?.endedAt).toBeUndefined();

    await act(async () => endStrengthSession(1_800_000_000));

    expect(result.current.session?.endedAt).toBe(1_800_000_010);
  });

  it('ends the lift at the moment of the press when the press is older than this launch', () => {
    endStrengthSession(1_800_000_000, 1_800_000_004_000);

    expect(strength.editLiveStrengthSession).toHaveBeenCalledWith({ kind: 'Stop' }, 1_800_000_004);
  });

  it('ends at the read when the press is stamped before the lift began or in the future', () => {
    endStrengthSession(1_800_000_000, 1_799_999_000_000);
    endStrengthSession(1_800_000_000, 1_900_000_000_000);

    const times = strength.editLiveStrengthSession.mock.calls.map((call: unknown[]) => call[1]);
    expect(times).toEqual([1_800_000_010, 1_800_000_010]);
  });

  it('leaves a lift that is another one, or already over, as it is', () => {
    endStrengthSession(1_700_000_000);
    strength.getLiveStrengthSession.mockReturnValue(stopped);
    endStrengthSession(1_800_000_000);

    expect(strength.editLiveStrengthSession).not.toHaveBeenCalled();
    expect(returnToLiveSession).not.toHaveBeenCalled();
  });

  it('does not open the screen when the engine refuses the stop', () => {
    strength.editLiveStrengthSession.mockImplementation(() => {
      throw new Error('refused');
    });
    endStrengthSession(1_800_000_000);

    expect(returnToLiveSession).not.toHaveBeenCalled();
  });
});

describe('strength session on the lock screen on Android', () => {
  beforeEach(() => {
    Platform.OS = 'android';
  });
  afterEach(() => {
    Platform.OS = 'ios';
  });

  it('schedules one sounding rest-end alert at the engine rest end', async () => {
    renderHook(() => useStrengthFocus(session, focus({})));
    await act(async () => {});
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    const request = Notifications.scheduleNotificationAsync.mock.calls[0][0];
    expect(request.trigger.date).toEqual(new Date(REST_ENDS_AT * 1000));
    expect(request.content.sound).toBe('default');
  });
});

describe('strength session heart rate', () => {
  beforeEach(() => {
    useRecordingStore.setState({ latestSensor: {} } as never);
  });

  it('sends a reading to the engine once the session has begun', () => {
    renderHook(() => useStrengthHeartRate(session));
    act(() => useRecordingStore.getState().setSensorSample('heartrate', 132));
    expect(strength.recordLiveHeartRate).toHaveBeenCalledWith(132, 1_800_000_010);
  });

  it('sends nothing before Begin', () => {
    renderHook(() => useStrengthHeartRate({ ...session, startedAt: undefined } as never));
    act(() => useRecordingStore.getState().setSensorSample('heartrate', 132));
    expect(strength.recordLiveHeartRate).not.toHaveBeenCalled();
  });

  it('sends each reading once', () => {
    const { rerender } = renderHook(() => useStrengthHeartRate(session));
    act(() => useRecordingStore.getState().setSensorSample('heartrate', 132));
    rerender({});
    expect(strength.recordLiveHeartRate).toHaveBeenCalledTimes(1);
  });
});

/** Deliver one engine channel to every listener that subscribed to it. */
function fireEngineChannel(channel: string) {
  const subscribe = getEngine()?.subscribe as unknown as jest.Mock;
  for (const [event, callback] of subscribe.mock.calls as [string, (p?: unknown) => void][]) {
    if (event === channel) callback(undefined);
  }
}

describe('strength session changed from a linked browser', () => {
  it('draws the set the browser ended and starts its rest, with the alert', async () => {
    const before = {
      ...session,
      exercises: [{ displayName: 'Squat', sets: [] }],
    } as unknown as FfiLiveStrengthSession;
    const after = {
      ...session,
      exercises: [{ displayName: 'Squat', sets: [{ reps: 12, done: true }] }],
    } as unknown as FfiLiveStrengthSession;
    strength.getLiveStrengthSession.mockReturnValue(before);
    strength.getLiveFocusState.mockReturnValue(setPhase());

    const { result } = renderHook(() => {
      const live = useLiveStrengthSession();
      useStrengthFocus(live.session, live.focus);
      return live;
    });
    await act(async () => {});

    strength.getLiveStrengthSession.mockReturnValue(after);
    strength.getLiveFocusState.mockReturnValue(focus({}));
    await act(async () => fireEngineChannel('strength'));

    expect(result.current.session).toBe(after);
    expect(result.current.focus?.restStartedAt).toBe(1_800_000_000);
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  });

  it('ends the card and the alert when a linked browser stops the workout', async () => {
    strength.getLiveStrengthSession.mockReturnValue(session);
    strength.getLiveFocusState.mockReturnValue(focus({}));
    renderHook(() => useStrengthFocus(session, focus({})));
    const { result } = renderHook(() => useLiveStrengthSession());
    await act(async () => {});

    strength.getLiveStrengthSession.mockReturnValue({ ...session, endedAt: 1_800_000_010 });
    await act(async () => fireEngineChannel('strength'));

    expect(result.current.session?.endedAt).toBe(1_800_000_010);
    expect(mockBridge.endNativeLiveActivity).toHaveBeenCalledTimes(1);
    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);
  });
});
