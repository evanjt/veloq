/**
 * Scenario: an athlete stops a ride, lands on review, and wants to carry on.
 * Stop is a plain press once the screen is unlocked, so a stop taken in error is
 * undone from review rather than guarded by a hold.
 *
 * Expected behaviour: Stop fires on one press, and reopening a stopped ride
 * returns it to a paused recording with its streams and laps intact and the
 * time spent on review counted as paused, not ridden.
 */

import React from 'react';
import { fireEvent, render, act } from '@testing-library/react-native';

import { ControlBar } from '@/features/recording/components/ControlBar';
import { useRecordingStore, movingMsAt } from '@/features/recording/stores/RecordingStore';
import { RecordingReturnPill } from '@/features/recording/components/RecordingReturnPill';
import { sessionReturnRoute } from '@/features/recording/lib/sessionReturnRoute';
import { navigateTo } from '@/shared/app/navigation';
import { useAuthStore } from '@/shared/app/AuthStore';
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

const barProps = {
  mode: 'gps' as never,
  onLap: jest.fn(),
  onPause: jest.fn(),
  onResume: jest.fn(),
  onStart: jest.fn(),
  onReview: jest.fn(),
};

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
      <ControlBar {...barProps} status="paused" onStop={onStop} />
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
      expect(sessionReturnRoute({ status: 'paused', activityType: 'Run' })).toBe('/recording/Run');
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
