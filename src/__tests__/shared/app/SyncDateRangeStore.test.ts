import { IDLE_EXTENDED_FETCH, isExtendedFetchRunning } from '@/shared/app/extendedFetch';
/**
 * SyncDateRangeStore Tests
 *
 * Tests the sync date range management including:
 * - Range expansion and locking
 * - Generation counter for race condition prevention
 * - Delayed unlock behaviour
 */

import { formatLocalDate } from '@/shared/time/localDay';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';

// Helper to get a date string N days from today
function daysFromToday(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return formatLocalDate(date);
}

describe('SyncDateRangeStore', () => {
  beforeEach(() => {
    // Use fake timers with a fixed system time to ensure consistent date calculations
    jest.useFakeTimers();
    // Set a fixed time at noon UTC to avoid date boundary issues
    jest.setSystemTime(new Date('2025-01-30T12:00:00Z'));

    // Reset store to initial state
    const defaultOldest = daysFromToday(-90);
    const defaultNewest = daysFromToday(0);

    useSyncDateRange.setState({
      oldest: defaultOldest,
      newest: defaultNewest,
      extendedFetch: IDLE_EXTENDED_FETCH,
      hasExpanded: false,
      isExpansionLocked: false,
      syncGeneration: 0,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('expandRange()', () => {
    it('expands oldest date when requested is earlier', () => {
      const currentOldest = useSyncDateRange.getState().oldest;
      const earlierDate = daysFromToday(-180);

      useSyncDateRange.getState().expandRange(earlierDate, currentOldest);

      expect(useSyncDateRange.getState().oldest).toBe(earlierDate);
      expect(useSyncDateRange.getState().hasExpanded).toBe(true);
      // Widening the range asks for a download, it does not start one. The
      // engine accepting the window is what says one is running.
      expect(useSyncDateRange.getState().extendedFetch).toBe(IDLE_EXTENDED_FETCH);
    });

    it('does not modify range when requested is within current range', () => {
      const state = useSyncDateRange.getState();
      const withinOldest = daysFromToday(-45);
      const withinNewest = daysFromToday(-5);

      useSyncDateRange.getState().expandRange(withinOldest, withinNewest);

      const newState = useSyncDateRange.getState();
      expect(newState.oldest).toBe(state.oldest);
      expect(newState.newest).toBe(state.newest);
      expect(newState.hasExpanded).toBe(false);
    });

    it('is blocked when expansion is locked', () => {
      useSyncDateRange.setState({ isExpansionLocked: true });

      const stateBefore = useSyncDateRange.getState();
      const requestedOldest = daysFromToday(-365);

      useSyncDateRange.getState().expandRange(requestedOldest, stateBefore.newest);

      // Range should NOT have changed
      expect(useSyncDateRange.getState().oldest).toBe(stateBefore.oldest);
      expect(useSyncDateRange.getState().hasExpanded).toBe(false);
    });
  });

  describe('reset()', () => {
    it('resets to default 90-day range', () => {
      // First expand the range
      useSyncDateRange.getState().expandRange(daysFromToday(-365), daysFromToday(30));

      useSyncDateRange.getState().reset();

      const state = useSyncDateRange.getState();
      expect(state.oldest).toBe(daysFromToday(-90));
      expect(state.newest).toBe(daysFromToday(0));
    });

    it('locks expansion after reset', () => {
      useSyncDateRange.getState().reset();

      expect(useSyncDateRange.getState().isExpansionLocked).toBe(true);
    });

    it('increments generation counter', () => {
      const genBefore = useSyncDateRange.getState().syncGeneration;

      useSyncDateRange.getState().reset();

      expect(useSyncDateRange.getState().syncGeneration).toBe(genBefore + 1);
    });
  });

  describe('Expansion Locking', () => {
    it('a reset cancels an unlock already pending, so its lock outlives the timer', () => {
      useSyncDateRange.setState({ isExpansionLocked: true });
      useSyncDateRange.getState().delayedUnlockExpansion();

      useSyncDateRange.getState().reset();
      jest.advanceTimersByTime(500);

      expect(useSyncDateRange.getState().isExpansionLocked).toBe(true);
    });
  });

  describe('the refusal expandRange gives back', () => {
    it('names the lock rather than returning silently', () => {
      useSyncDateRange.setState({ isExpansionLocked: true });

      expect(useSyncDateRange.getState().expandRange(daysFromToday(-365), daysFromToday(0))).toBe(
        'locked'
      );
    });
  });

  describe('the widened-range download', () => {
    it('runs from the accepted window until the engine lets the slot go', () => {
      useSyncDateRange.getState().windowAccepted();
      expect(isExtendedFetchRunning(useSyncDateRange.getState().extendedFetch)).toBe(true);

      useSyncDateRange.getState().syncStateChanged(true);
      expect(useSyncDateRange.getState().extendedFetch.phase).toBe('downloading');

      useSyncDateRange.getState().syncStateChanged(false);
      expect(isExtendedFetchRunning(useSyncDateRange.getState().extendedFetch)).toBe(false);
    });

    it('is cleared by a reset along with the range', () => {
      useSyncDateRange.getState().windowAccepted();

      useSyncDateRange.getState().reset();

      expect(useSyncDateRange.getState().extendedFetch).toBe(IDLE_EXTENDED_FETCH);
    });
  });
});
