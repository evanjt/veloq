import { renderHook, act } from '@testing-library/react-native';

import { useThrottledValue } from '@/shared/ui/useThrottledValue';

const INTERVAL = 16;

// Date.now starts far from zero so the first value always counts as a quiet gap.
beforeEach(() => {
  jest.useFakeTimers({ now: 1_000_000 });
});

afterEach(() => {
  jest.useRealTimers();
});

const mount = (initial: string) =>
  renderHook(({ value }: { value: string }) => useThrottledValue(value, INTERVAL), {
    initialProps: { value: initial },
  });

const advance = async (ms: number) => {
  await act(() => {
    jest.advanceTimersByTime(ms);
  });
};

describe('useThrottledValue', () => {
  it('settles on the last value once the window closes, with nothing landing after it', async () => {
    const hook = await mount('start');
    await advance(INTERVAL * 3);
    const seen: string[] = [];
    const record = () => seen.push(hook.result.current);

    await hook.rerender({ value: 'A' });
    record();
    await advance(5);
    await hook.rerender({ value: 'B' });
    record();
    await advance(5);
    await hook.rerender({ value: 'C' });
    record();

    await advance(INTERVAL - 10 - 1);
    expect(hook.result.current).toBe('A');
    await advance(1);
    expect(hook.result.current).toBe('C');
    record();

    await advance(INTERVAL * 10);
    record();

    expect(jest.getTimerCount()).toBe(0);
    expect(seen).toEqual(['A', 'A', 'A', 'C', 'C']);
  });
});
