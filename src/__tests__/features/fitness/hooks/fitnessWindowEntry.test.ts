/**
 * Scenario: the Fitness tab has been opened once and stays mounted. An HRV
 * card's View in detail sends `range=1m&date=…`, and the tab stayed on
 * whatever range it was left on with no day selected, because the params only
 * seeded its first render. On a cold start the range applied and the day was
 * cleared the moment the params were, because clearing them re-ran the reset.
 *
 * Expected behaviour: an entry applies its range and day whenever it arrives,
 * mounted or cold, and clearing the params afterwards leaves them in place. A
 * range the athlete picks keeps the pinned day while it lies inside the new period.
 */

import { act, renderHook } from '@testing-library/react-native';

import { DAY_HOLD_MS, useFitnessWindow } from '@/features/fitness/hooks/useFitnessWindow';
import type { FitnessEntry } from '@/shared/app/fitnessEntry';
import { formatLocalDate } from '@/shared/time/localDay';
import { TIME } from '@/shared/app/time';

const NONE: FitnessEntry = { range: null, date: null };
const HRV: FitnessEntry = { range: '1m', date: '2026-09-10' };

/** The screen as the router drives it: params in, cleared once consumed. */
async function mountWith(initial: FitnessEntry) {
  let params = initial;
  const clearEntry = jest.fn(() => {
    params = NONE;
  });
  const hook = await renderHook(
    ({ entry }: { entry: FitnessEntry }) => useFitnessWindow(entry, clearEntry),
    { initialProps: { entry: params } }
  );
  const settle = async () => {
    for (let i = 0; i < 3; i += 1) await hook.rerender({ entry: params });
  };
  const navigate = async (entry: FitnessEntry) => {
    params = entry;
    await settle();
  };
  await settle();
  return { hook, navigate, clearEntry };
}

describe('the fitness window an insight opens', () => {
  it('keeps the day selected on a cold start once the params clear', async () => {
    const { hook, clearEntry } = await mountWith(HRV);

    expect(clearEntry).toHaveBeenCalled();
    expect(hook.result.current.timeRange).toBe('1m');
    expect(hook.result.current.selectedDate).toBe('2026-09-10');
  });

  it('opens on the range a cold link names rather than the default', async () => {
    const { hook } = await mountWith({ range: '1y', date: null });

    expect(hook.result.current.timeRange).toBe('1y');
  });

  it('applies the range and day to a screen that is already mounted', async () => {
    const { hook, navigate } = await mountWith(NONE);
    expect(hook.result.current.timeRange).toBe('1m');

    await navigate(HRV);

    expect(hook.result.current.timeRange).toBe('1m');
    expect(hook.result.current.selectedDate).toBe('2026-09-10');
  });

  it('applies a second entry over the first', async () => {
    const { hook, navigate } = await mountWith(HRV);

    await navigate({ range: '3m', date: '2026-08-01' });

    expect(hook.result.current.timeRange).toBe('3m');
    expect(hook.result.current.selectedDate).toBe('2026-08-01');
  });

  it('takes a day from outside the charts and leaves no chart crosshair on the last scrub', async () => {
    const { hook } = await mountWith(NONE);
    hook.result.current.sharedSelectedIdx.value = 4;

    await act(() => hook.result.current.selectDay('2026-07-03'));

    expect(hook.result.current.selectedDate).toBe('2026-07-03');
    expect(hook.result.current.sharedSelectedIdx.value).toBe(-1);
    expect(hook.result.current.timeRange).toBe('1m');
  });

  it('drops a pinned day when the entry names only a range', async () => {
    const { hook, navigate } = await mountWith(HRV);

    await navigate({ range: '3m', date: null });

    expect(hook.result.current.timeRange).toBe('3m');
    expect(hook.result.current.selectedDate).toBeNull();
  });

  describe('a day a chart scrub picks', () => {
    beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }));
    afterEach(() => jest.useRealTimers());

    it('stays after the finger lifts, then clears with the crosshair once the hold ends', async () => {
      const { hook } = await mountWith(NONE);
      await act(async () => {
        hook.result.current.handleInteractionChange(true);
        hook.result.current.handleDateSelect('2026-07-03');
      });
      hook.result.current.sharedSelectedIdx.set(4);

      await act(async () => {
        hook.result.current.handleInteractionChange(false);
        hook.result.current.handleDateSelect(null);
      });
      expect(hook.result.current.selectedDate).toBe('2026-07-03');

      await act(() => jest.advanceTimersByTime(DAY_HOLD_MS - 1));
      expect(hook.result.current.selectedDate).toBe('2026-07-03');

      await act(() => jest.advanceTimersByTime(1));
      expect(hook.result.current.selectedDate).toBeNull();
      expect(hook.result.current.sharedSelectedIdx.get()).toBe(-1);
    });

    it('restarts the hold when a new scrub begins', async () => {
      const { hook } = await mountWith(NONE);
      await act(async () => {
        hook.result.current.handleDateSelect('2026-07-03');
        hook.result.current.handleDateSelect(null);
      });
      await act(() => jest.advanceTimersByTime(DAY_HOLD_MS - 1000));
      await act(async () => {
        hook.result.current.handleInteractionChange(true);
        hook.result.current.handleDateSelect('2026-07-04');
      });
      await act(() => jest.advanceTimersByTime(DAY_HOLD_MS * 2));

      expect(hook.result.current.selectedDate).toBe('2026-07-04');
    });

    it('never clears a day a link or the day bar pinned', async () => {
      const { hook } = await mountWith(HRV);
      await act(async () => {
        hook.result.current.handleDateSelect(null);
      });
      await act(() => jest.advanceTimersByTime(DAY_HOLD_MS * 2));
      expect(hook.result.current.selectedDate).toBe('2026-09-10');

      await act(() => hook.result.current.selectDay('2026-07-03'));
      await act(() => jest.advanceTimersByTime(DAY_HOLD_MS * 2));
      expect(hook.result.current.selectedDate).toBe('2026-07-03');
    });
  });

  describe('a range the athlete picks', () => {
    const daysBack = (n: number) => formatLocalDate(new Date(Date.now() - n * TIME.DAY));

    beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }));
    afterEach(() => jest.useRealTimers());

    it('keeps a pinned day that lies inside the new period', async () => {
      const { hook } = await mountWith({ range: '1y', date: daysBack(10) });

      await act(() => hook.result.current.changeTimeRange('1m'));

      expect(hook.result.current.timeRange).toBe('1m');
      expect(hook.result.current.selectedDate).toBe(daysBack(10));
    });

    it('drops a pinned day that lies before the new period', async () => {
      const { hook } = await mountWith({ range: '1y', date: daysBack(10) });

      await act(() => hook.result.current.changeTimeRange('7d'));

      expect(hook.result.current.timeRange).toBe('7d');
      expect(hook.result.current.selectedDate).toBeNull();
    });

    it('resets the shared crosshair index either way', async () => {
      const { hook } = await mountWith({ range: '1y', date: daysBack(10) });
      hook.result.current.sharedSelectedIdx.set(4);

      await act(() => hook.result.current.changeTimeRange('1m'));

      expect(hook.result.current.sharedSelectedIdx.get()).toBe(-1);
    });
  });
});
