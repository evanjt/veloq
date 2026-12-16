import React from 'react';
import { AccessibilityInfo, Animated } from 'react-native';
import { act, fireEvent, render, screen, renderHook } from '@testing-library/react-native';
import { ControlBar } from '@/features/recording/components/ControlBar';
import { StatusSlot } from '@/features/recording/components/StatusSlot';
import { useLapBanner } from '@/features/recording/hooks/useLapBanner';
import { useRecordingHandlers } from '@/features/recording/hooks/useRecordingHandlers';
import { useRecordingStore, movingMsAt } from '@/features/recording/stores/RecordingStore';
import * as haptics from '@/shared/ui/haptics';
import { i18n, initialiseI18n } from '@/i18n';
import { TimerHeader } from '@/features/recording/components/TimerHeader';
import { useInitRecordingEffect } from '@/features/recording/hooks/useInitRecordingEffect';
import { RecordingReturnPill } from '@/features/recording/components/RecordingReturnPill';
import { sessionReturnRoute } from '@/features/recording/lib/sessionReturnRoute';
import { navigateTo } from '@/shared/app/navigation';
import { useAuthStore } from '@/shared/app/AuthStore';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('@/features/recording/lib/recordingOwner', () =>
  require('@/__tests__/__shared__/recordingOwnerStandIn').recordingOwnerStandIn()
);

jest.mock('@/features/recording/components/GpsSignalIndicator', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/components/GpsSignalIndicator',
    [
      () => ({
        GpsSignalIndicator: () => null,
      }),
      () => jest.requireActual('@/features/recording/components/GpsSignalIndicator'),
    ]
  )
);

jest.mock('@/shared/native/engine', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({ isEngineReady: () => true, getEngine: () => null }),
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('@/shared/ui/haptics', () =>
  require('../__shared__/moduleVariants').variants('@/shared/ui/haptics', [
    () => {
      const actual = jest.requireActual('@/shared/ui/haptics');
      return Object.fromEntries(Object.keys(actual).map((name) => [name, jest.fn()]));
    },
    () => jest.requireActual('@/shared/ui/haptics'),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/navigation',
    [() => jest.requireActual('@/shared/app/navigation'), () => ({ navigateTo: jest.fn() })],
    1
  )
);

const noop = () => {};

function LiveScreen({ gpsWarning = null }: { gpsWarning?: string | null }) {
  const lapBanner = useLapBanner();
  const { handleLap, handlePause, handleResume } = useRecordingHandlers();
  const status = useRecordingStore((s) => s.status);
  return (
    <>
      <StatusSlot
        backgroundTrackingWarning={null}
        gpsWarning={gpsWarning}
        sensorIssue={null}
        splitBanner={null}
        lapBanner={lapBanner}
        onDismissGpsWarning={noop}
      />
      <ControlBar
        status={status}
        mode="gps"
        onLap={handleLap}
        onPause={handlePause}
        onResume={handleResume}
        onStart={noop}
        onStop={noop}
        onReview={noop}
      />
    </>
  );
}

async function advance(ms: number) {
  await act(() => jest.advanceTimersByTime(ms));
}

const started = () => useRecordingStore.getState().startRecording as jest.Mock;

const headerProps = {
  currentActivityType: 'Ride' as never,
  statusPulse: new Animated.Value(1),
  mode: 'gps' as never,
  accuracy: 4,
  autoPaused: false,
  isLocked: false,
  textPrimary: '#000',
  textSecondary: '#666',
  onOpenTypePicker: jest.fn(),
  onLock: jest.fn(),
};

const barProps = {
  mode: 'gps' as never,
  onLap: jest.fn(),
  onPause: jest.fn(),
  onResume: jest.fn(),
  onStop: jest.fn(),
  onReview: jest.fn(),
};

const barPropsStoppedRide = {
  mode: 'gps' as never,
  onLap: jest.fn(),
  onPause: jest.fn(),
  onResume: jest.fn(),
  onStart: jest.fn(),
  onReview: jest.fn(),
};

afterAll(settleVariants);

describe('lapPressFeedback', () => {
  beforeAll(() => {
    useVariant('@/features/recording/components/GpsSignalIndicator', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/ui/haptics', 0);
    useVariant('@/shared/app/navigation', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: an athlete presses Lap with the phone on a mount in sunlight, or with gloves on. A
   * haptic alone cannot tell a lap that registered from a press that missed.
   *
   * Expected behaviour: a lap press shows and announces "Lap n · m:ss" for a few seconds, above
   * any standing warning. Lap, Pause, Resume, Start and Finish tick, since a finished ride can be
   * resumed from review, a manual save fires the success pattern, nothing fires the strong
   * impact, and Review, which only opens the next screen, fires nothing.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-03-01T08:00:00Z') });
    jest.clearAllMocks();
    useRecordingStore.getState().reset();
    useRecordingStore.getState().startRecording('Ride', 'gps');
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('a lap press', () => {
    vaultIt('shows and announces the lap with its time, then clears', async () => {
      const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
      await render(<LiveScreen />);

      await advance(83_000);
      await fireEvent.press(screen.getByTestId('control-lap'));

      const first = i18n.t('recording.lapBanner', { n: 1, time: '1:23' });
      expect(first).toBe('Lap 1 · 1:23');
      expect(screen.getByText(first)).toBeTruthy();
      expect(announce).toHaveBeenCalledWith(first);

      await advance(4_000);
      expect(screen.queryByText(first)).toBeNull();
    });

    it('times the second lap from the first', async () => {
      await render(<LiveScreen />);

      await advance(60_000);
      await fireEvent.press(screen.getByTestId('control-lap'));
      await advance(1_000);
      await fireEvent.press(screen.getByTestId('control-lap'));

      expect(screen.queryByText('Lap 1 · 1:00')).toBeNull();
      expect(screen.getByText('Lap 2 · 0:01')).toBeTruthy();
    });

    vaultIt('shows over a standing GPS warning, which returns once the lap clears', async () => {
      await render(<LiveScreen gpsWarning="Weak signal" />);
      expect(screen.getByText('Weak signal')).toBeTruthy();

      await advance(5_000);
      await fireEvent.press(screen.getByTestId('control-lap'));
      expect(screen.getByText('Lap 1 · 0:05')).toBeTruthy();

      await advance(4_000);
      expect(screen.getByText('Weak signal')).toBeTruthy();
    });

    vaultIt('does not announce laps already taken when the screen mounts', async () => {
      await advance(10_000);
      await act(() => useRecordingStore.getState().addLap());
      await render(<LiveScreen />);

      expect(screen.queryByText('Lap 1 · 0:10')).toBeNull();
    });

    vaultIt('shows nothing for a press the store refuses, while paused', async () => {
      await act(() => useRecordingStore.getState().pauseRecording());
      await render(<LiveScreen />);
      await act(() => useRecordingStore.getState().addLap());

      expect(screen.queryByTestId('status-slot-lap')).toBeNull();
    });
  });

  describe('the bar haptics', () => {
    const bar = {
      mode: 'gps' as const,
      onLap: noop,
      onPause: noop,
      onResume: noop,
      onStart: noop,
      onStop: noop,
      onReview: noop,
    };

    async function press(status: 'idle' | 'recording' | 'paused' | 'stopped', testID: string) {
      jest.clearAllMocks();
      const view = await render(<ControlBar {...bar} status={status} />);
      await fireEvent.press(view.getByTestId(testID));
      view.unmount();
    }

    vaultIt.each([
      ['recording', 'control-lap'],
      ['recording', 'control-pause'],
      ['paused', 'control-resume'],
      ['idle', 'control-start'],
      ['recording', 'control-stop'],
      ['paused', 'control-stop'],
    ] as const)('ticks for a change of state, %s %s', async (status, testID) => {
      await press(status, testID);
      expect(haptics.selection).toHaveBeenCalledTimes(1);
      expect(haptics.medium).not.toHaveBeenCalled();
      expect(haptics.success).not.toHaveBeenCalled();
    });

    vaultIt('fires the success pattern for a manual save, which commits the entry', async () => {
      jest.clearAllMocks();
      const view = await render(<ControlBar {...bar} mode="manual" status="idle" />);
      await fireEvent.press(view.getByTestId('control-save'));
      expect(haptics.success).toHaveBeenCalledTimes(1);
      expect(haptics.medium).not.toHaveBeenCalled();
      expect(haptics.selection).not.toHaveBeenCalled();
    });

    vaultIt('fires nothing for Review, which only opens the next screen', async () => {
      await press('stopped', 'control-review');
      expect(haptics.medium).not.toHaveBeenCalled();
      expect(haptics.selection).not.toHaveBeenCalled();
      expect(haptics.light).not.toHaveBeenCalled();
    });
  });

  describe('cancelledArmStaysOnTheScreen', () => {
    // Scenario: a one-tap system entry lands on the recording screen idle, so the
    // athlete can wake a strap or correct the sport before beginning.
    //
    // Expected behaviour: the bar offers Start, nothing on the screen reads as a
    // recording in progress, and the sport held when Start is pressed is the one
    // recorded.

    describe('the bar of an idle recording screen', () => {
      it('offers Start while nothing is recording', async () => {
        const onStart = jest.fn();
        const { getByTestId, queryByTestId } = await render(
          <ControlBar {...barProps} status="idle" onStart={onStart} />
        );

        await fireEvent.press(getByTestId('control-start'));

        expect(onStart).toHaveBeenCalledTimes(1);
        expect(queryByTestId('control-pause')).toBeNull();
        expect(queryByTestId('control-resume')).toBeNull();
      });

      vaultIt('keeps the recording bar for a ride that is under way', async () => {
        const { getByTestId, queryByTestId } = await render(
          <ControlBar {...barProps} status="recording" onStart={jest.fn()} />
        );

        expect(getByTestId('control-pause')).toBeTruthy();
        expect(queryByTestId('control-start')).toBeNull();
      });
    });

    describe('the header of a screen that is not recording', () => {
      vaultIt('shows no REC or PAUSED badge while idle', async () => {
        const { queryByTestId } = await render(
          <TimerHeader {...headerProps} status={'idle' as never} />
        );

        expect(queryByTestId('recording-status')).toBeNull();
      });

      vaultIt('still badges a paused ride', async () => {
        const { getByTestId } = await render(
          <TimerHeader {...headerProps} status={'paused' as never} />
        );

        expect(getByTestId('recording-status')).toBeTruthy();
      });
    });

    describe('starting from an idle screen', () => {
      const startRecordingAtLoad = useRecordingStore.getState().startRecording;

      beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        useRecordingStore.getState().reset();
        jest.spyOn(useRecordingStore.getState(), 'startRecording').mockImplementation(jest.fn());
      });

      afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        useRecordingStore.setState({ startRecording: startRecordingAtLoad });
      });

      const idle = () =>
        renderHook(() => useInitRecordingEffect('idle', 'Ride', undefined, true, 'quickstart'));

      it('records the sport chosen on the screen, not the one tapped', async () => {
        const { result } = await idle();
        await act(() => useRecordingStore.getState().changeActivityType('Run'));

        await act(() => result.current.startNow());

        expect(started()).toHaveBeenCalledWith('Run', 'gps', undefined);
      });

      it('starts nothing on its own', async () => {
        const { result } = await idle();
        await act(() => {
          jest.advanceTimersByTime(10_000);
        });
        expect(result.current).toBeDefined();

        expect(started()).not.toHaveBeenCalled();
      });

      it('starts once when Start is pressed twice', async () => {
        const { result } = await idle();

        await act(() => result.current.startNow());
        await act(() => result.current.startNow());

        expect(started()).toHaveBeenCalledTimes(1);
      });
    });
  });
});

describe('stoppedRide', () => {
  beforeAll(() => {
    useVariant('@/features/recording/components/GpsSignalIndicator', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/ui/haptics', 1);
    useVariant('@/shared/app/navigation', 1);
  });

  /**
   * Scenario: an athlete stops a ride, lands on review, and wants to carry on.
   * Stop is a plain press once the screen is unlocked, so a stop taken in error is
   * undone from review rather than guarded by a hold.
   *
   * Expected behaviour: Stop fires on one press, and reopening a stopped ride
   * returns it to a paused recording with its streams and laps intact and the
   * time spent on review counted as paused, not ridden.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    useRecordingStore.getState().reset();
  });

  afterEach(() => jest.useRealTimers());

  describe('Stop on a paused ride', () => {
    vaultIt('fires on a single press, with no hold', async () => {
      const onStop = jest.fn();
      const { getByTestId } = await render(
        <ControlBar {...barPropsStoppedRide} status="paused" onStop={onStop} />
      );

      await fireEvent.press(getByTestId('control-stop'));

      expect(onStop).toHaveBeenCalledTimes(1);
    });
  });

  describe('reopenStoppedRecording', () => {
    function stoppedRide() {
      const s = useRecordingStore.getState();
      s.startRecording('Ride', 'gps');
      jest.advanceTimersByTime(60_000);
      s.addLap();
      useRecordingStore.getState().stopRecording();
    }

    it('returns a stopped ride to paused with its laps and clock intact', () => {
      stoppedRide();
      const before = useRecordingStore.getState();
      const movingAtStop = movingMsAt(before, Date.now());
      const startTime = before.startTime;

      jest.advanceTimersByTime(30_000);
      useRecordingStore.getState().reopenStoppedRecording();

      const after = useRecordingStore.getState();
      expect(after.status).toBe('paused');
      expect(after.stopTime).toBeNull();
      expect(after.startTime).toBe(startTime);
      expect(after.laps).toHaveLength(before.laps.length);
      expect(movingMsAt(after, Date.now())).toBe(movingAtStop);

      jest.advanceTimersByTime(10_000);
      useRecordingStore.getState().resumeRecording();
      const resumed = useRecordingStore.getState();
      expect(resumed.status).toBe('recording');
      expect(movingMsAt(resumed, Date.now())).toBe(movingAtStop);
      expect(resumed.pauseIntervals.slice(-2)).toEqual([
        { start: 60, end: 90 },
        { start: 90, end: 100 },
      ]);
    });

    vaultIt('does nothing to a ride that is not stopped', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      useRecordingStore.getState().reopenStoppedRecording();
      expect(useRecordingStore.getState().status).toBe('recording');
    });

    it('does nothing to a stopped ride the library already holds', () => {
      stoppedRide();
      const { startTime } = useRecordingStore.getState();
      useRecordingStore.setState({ athleteId: 'i1' });
      useRecordingStore.getState().markSavedToLibrary('i1', startTime as number);
      useRecordingStore.getState().reopenStoppedRecording();
      expect(useRecordingStore.getState().status).toBe('stopped');
    });
  });

  describe('stoppedRideIsReachable', () => {
    // Scenario: an athlete stops a ride, lands on review, and taps back to look at
    // the map again. The live screen underneath showed Lap, Pause and Stop, none of
    // which does anything to a stopped ride, and leaving it showed no pill and no
    // way back, so the unsaved ride was reachable only after a process death.
    //
    // Expected behaviour: a stopped ride is a session to return to, and every way
    // back leads to review.

    const barProps = {
      mode: 'gps' as never,
      onLap: jest.fn(),
      onPause: jest.fn(),
      onResume: jest.fn(),
      onStart: jest.fn(),
      onStop: jest.fn(),
    };

    beforeEach(() => {
      jest.clearAllMocks();
      useRecordingStore.getState().reset();
      useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true });
    });

    describe('the live screen under a stopped ride', () => {
      vaultIt('offers review rather than the recording controls', async () => {
        const onReview = jest.fn();
        const { getByTestId, queryByTestId } = await render(
          <ControlBar {...barProps} status="stopped" onReview={onReview} />
        );

        await fireEvent.press(getByTestId('control-review'));

        expect(onReview).toHaveBeenCalledTimes(1);
        expect(queryByTestId('control-pause')).toBeNull();
        expect(queryByTestId('control-lap')).toBeNull();
        expect(queryByTestId('control-start')).toBeNull();
      });
    });

    describe('the way back to a session', () => {
      it('sends a stopped ride to review', () => {
        expect(sessionReturnRoute({ status: 'stopped', activityType: 'Ride' })).toBe(
          '/recording/review'
        );
      });

      vaultIt('sends a live ride to its recording screen', () => {
        expect(sessionReturnRoute({ status: 'recording', activityType: 'Ride' })).toBe(
          '/recording/Ride'
        );
        expect(sessionReturnRoute({ status: 'paused', activityType: 'Run' })).toBe(
          '/recording/Run'
        );
      });

      it('returns a live strength workout to its screen, unless a ride holds the store', () => {
        const idle = { status: 'idle', activityType: null, strengthLive: true } as const;
        expect(sessionReturnRoute(idle)).toBe('/recording/WeightTraining');
        expect(
          sessionReturnRoute({ status: 'recording', activityType: 'Ride', strengthLive: true })
        ).toBe('/recording/Ride');
      });

      vaultIt('has nowhere to send an idle store', () => {
        expect(sessionReturnRoute({ status: 'idle', activityType: null })).toBeNull();
        expect(sessionReturnRoute({ status: 'idle', activityType: 'Ride' })).toBeNull();
      });

      it('has nowhere to send a stopped ride the library already holds', () => {
        expect(
          sessionReturnRoute({ status: 'stopped', activityType: 'Ride', savedToLibrary: true })
        ).toBeNull();
      });

      vaultIt('hides the pill for a stopped ride the library already holds', async () => {
        useRecordingStore.getState().startRecording('Ride', 'gps');
        useRecordingStore.getState().stopRecording();
        useRecordingStore.setState({ savedToLibrary: true });
        const view = await render(<RecordingReturnPill />);
        expect(view.queryByTestId('recording-return-pill')).toBeNull();
      });

      it('shows the pill for a stopped ride and opens review from it', async () => {
        useRecordingStore.getState().startRecording('Ride', 'gps');
        useRecordingStore.getState().stopRecording();

        const { getByTestId } = await render(<RecordingReturnPill />);
        await fireEvent.press(getByTestId('recording-return-pill'));

        expect(navigateTo).toHaveBeenCalledWith('/recording/review');
      });

      it('hides the pill after sign-out', async () => {
        useRecordingStore.getState().startRecording('Ride', 'gps');
        useRecordingStore.getState().stopRecording();
        const view = await render(<RecordingReturnPill />);
        expect(view.queryByTestId('recording-return-pill')).not.toBeNull();
        await act(() => useAuthStore.setState({ isAuthenticated: false }));
        expect(view.queryByTestId('recording-return-pill')).toBeNull();
      });

      it("hides one athlete's stopped ride from another who signs in", async () => {
        useRecordingStore.getState().startRecording('Ride', 'gps');
        useRecordingStore.getState().stopRecording();
        const view = await render(<RecordingReturnPill />);
        expect(view.queryByTestId('recording-return-pill')).not.toBeNull();
        await act(() => useAuthStore.setState({ athleteId: 'i2', isAuthenticated: true }));
        expect(view.queryByTestId('recording-return-pill')).toBeNull();
      });

      it('hides a stopped ride that has no athlete', async () => {
        useRecordingStore.getState().startRecording('Ride', 'gps');
        useRecordingStore.getState().stopRecording();
        useRecordingStore.setState({ athleteId: null });
        const view = await render(<RecordingReturnPill />);
        expect(view.queryByTestId('recording-return-pill')).toBeNull();
      });

      vaultIt('does not present a manual review draft as a live ride', async () => {
        useRecordingStore.getState().startRecording('Yoga', 'manual');
        const view = await render(<RecordingReturnPill />);
        expect(view.queryByTestId('recording-return-pill')).toBeNull();
      });
    });
  });
});
