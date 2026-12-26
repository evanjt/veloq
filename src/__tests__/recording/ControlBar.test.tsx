import { act, fireEvent, render, screen, renderHook } from '@testing-library/react-native';
import { ControlBar } from '@/features/recording/components/ControlBar';
import { StatusSlot } from '@/features/recording/components/StatusSlot';
import { useLapBanner } from '@/features/recording/hooks/useLapBanner';
import { useRecordingHandlers } from '@/features/recording/hooks/useRecordingHandlers';
import { useRecordingStore, movingMsAt } from '@/features/recording/stores/RecordingStore';
import { initialiseI18n } from '@/i18n';
import { useInitRecordingEffect } from '@/features/recording/hooks/useInitRecordingEffect';
import { RecordingReturnPill } from '@/features/recording/components/RecordingReturnPill';
import { sessionReturnRoute } from '@/features/recording/lib/sessionReturnRoute';
import { returnToLiveSession } from '@/shared/app/navigation';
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
    [
      () => jest.requireActual('@/shared/app/navigation'),
      () => ({ navigateTo: jest.fn(), returnToLiveSession: jest.fn() }),
    ],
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

const barProps = {
  mode: 'gps' as never,
  onLap: jest.fn(),
  onPause: jest.fn(),
  onResume: jest.fn(),
  onStop: jest.fn(),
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
    it('times the second lap from the first', async () => {
      await render(<LiveScreen />);

      await advance(60_000);
      await fireEvent.press(screen.getByTestId('control-lap'));
      await advance(1_000);
      await fireEvent.press(screen.getByTestId('control-lap'));

      expect(screen.queryByText('Lap 1 · 1:00')).toBeNull();
      expect(screen.getByText('Lap 2 · 0:01')).toBeTruthy();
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

    it('does nothing to a stopped ride the library already holds', () => {
      stoppedRide();
      const { sessionId } = useRecordingStore.getState();
      useRecordingStore.setState({ athleteId: 'i1' });
      useRecordingStore.getState().markSavedToLibrary('i1', sessionId as number);
      useRecordingStore.getState().reopenStoppedRecording();
      expect(useRecordingStore.getState().status).toBe('stopped');
    });
  });

  describe('stoppedRideIsReachable', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      useRecordingStore.getState().reset();
      useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true });
    });

    describe('the way back to a session', () => {
      it('sends a stopped ride to review', () => {
        expect(sessionReturnRoute({ status: 'stopped', activityType: 'Ride' })).toBe(
          '/recording/review'
        );
      });

      it('returns a live strength workout to its screen, unless a ride holds the store', () => {
        const idle = { status: 'idle', activityType: null, strengthLive: true } as const;
        expect(sessionReturnRoute(idle)).toBe('/recording/WeightTraining');
        expect(
          sessionReturnRoute({ status: 'recording', activityType: 'Ride', strengthLive: true })
        ).toBe('/recording/Ride');
      });

      it('has nowhere to send a stopped ride the library already holds', () => {
        expect(
          sessionReturnRoute({ status: 'stopped', activityType: 'Ride', savedToLibrary: true })
        ).toBeNull();
      });

      it('shows the pill for a stopped ride and opens review from it', async () => {
        useRecordingStore.getState().startRecording('Ride', 'gps');
        useRecordingStore.getState().stopRecording();

        const { getByTestId } = await render(<RecordingReturnPill />);
        await fireEvent.press(getByTestId('recording-return-pill'));

        expect(returnToLiveSession).toHaveBeenCalledWith('/recording/review');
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
    });
  });
});
