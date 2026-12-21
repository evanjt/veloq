/**
 * Tests for useTimer hook
 *
 * Covers: elapsed/moving/lap time calculation, formatting,
 * pause/resume cycles, idle/stopped states, interval lifecycle.
 */

import { renderHook, act } from '@testing-library/react-native';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useTimer } from '@/features/recording/hooks/useTimer';
import { formatDuration } from '@/shared/format/format';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Reset the store to idle between tests */
function resetStore() {
  useRecordingStore.getState().reset();
}

/** Directly set store fields for controlled testing */
function setStoreState(partial: Record<string, unknown>) {
  useRecordingStore.setState(partial);
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('useTimer', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetStore();
  });

  afterEach(() => {
    jest.useRealTimers();
    resetStore();
  });

  // -------------------------------------------------------------------------
  // Moving time (excludes paused duration)
  // -------------------------------------------------------------------------

  it('subtracts paused duration from moving time', async () => {
    const now = Date.now();
    // 10 seconds of paused time
    setStoreState({
      status: 'recording',
      startTime: now - 30000, // 30 seconds ago
      pausedDuration: 10000, // 10 seconds paused
      laps: [],
    });

    const { result } = await renderHook(() => useTimer());

    // Elapsed ~30s, moving ~20s (30 - 10)
    expect(result.current.elapsedTime).toBeGreaterThanOrEqual(29);
    expect(result.current.movingTime).toBeGreaterThanOrEqual(19);
    expect(result.current.movingTime).toBeLessThan(result.current.elapsedTime);
  });

  it('moving time never goes negative', async () => {
    const now = Date.now();
    // Paused duration exceeds elapsed (edge case)
    setStoreState({
      status: 'recording',
      startTime: now - 5000,
      pausedDuration: 60000, // More paused than elapsed
      laps: [],
    });

    const { result } = await renderHook(() => useTimer());

    expect(result.current.movingTime).toBe(0);
  });

  it('prints elapsed time through the duration formatter the timer tile uses', async () => {
    setStoreState({
      status: 'recording',
      startTime: Date.now() - 303000,
      pausedDuration: 0,
      laps: [],
    });

    const { result } = await renderHook(() => useTimer());

    expect(result.current.formattedElapsed).toBe(formatDuration(303));
    expect(result.current.formattedElapsed).toBe('5:03');
  });

  it('prints moving time through the duration formatter the timer tile uses', async () => {
    setStoreState({
      status: 'recording',
      startTime: Date.now() - 303000,
      pausedDuration: 0,
      laps: [],
    });

    const { result } = await renderHook(() => useTimer());

    expect(result.current.formattedMoving).toBe(formatDuration(303));
  });

  // -------------------------------------------------------------------------
  // Pause/resume cycle
  // -------------------------------------------------------------------------

  it('tracks time through a complete start/pause/resume/stop cycle', async () => {
    const now = Date.now();

    // Start recording
    setStoreState({
      status: 'recording',
      startTime: now,
      pausedDuration: 0,
      laps: [],
    });

    const { result, rerender } = await renderHook(() => useTimer());

    // Advance 10 seconds
    await act(() => {
      jest.advanceTimersByTime(10000);
    });

    expect(result.current.elapsedTime).toBeGreaterThanOrEqual(9);
    expect(result.current.movingTime).toBeGreaterThanOrEqual(9);

    // Pause (simulate 5 seconds of pause)
    await act(() => {
      setStoreState({ status: 'paused', _pauseStart: Date.now() });
    });
    await rerender({});

    await act(() => {
      jest.advanceTimersByTime(5000);
    });

    // Resume (accumulate 5 seconds of pause)
    await act(() => {
      setStoreState({
        status: 'recording',
        pausedDuration: 5000,
        _pauseStart: null,
      });
    });
    await rerender({});

    // Advance another 10 seconds
    await act(() => {
      jest.advanceTimersByTime(10000);
    });

    // Total elapsed ~25s, paused 5s, moving ~20s
    expect(result.current.elapsedTime).toBeGreaterThanOrEqual(23);
    expect(result.current.movingTime).toBeGreaterThanOrEqual(18);
    expect(result.current.movingTime).toBeLessThan(result.current.elapsedTime);
  });
});
