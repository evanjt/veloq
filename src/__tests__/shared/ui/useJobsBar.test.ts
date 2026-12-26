import { act, renderHook } from '@testing-library/react-native';

import { motionPairs } from '@/theme';
import { useJobsBar } from '@/shared/ui/useJobsBar';

const START = 1_000_000;
const FOLD = motionPairs.notice.exit;

// The effect that schedules the next phase can run after the clock has already
// passed it, as on a busy phone. The bar must still fold, not stay out for good.
beforeEach(() => {
  jest.useFakeTimers({ now: START });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('useJobsBar', () => {
  it('folds to closed when the clock passes the fold before the effect runs after a close', async () => {
    const hook = renderHook(() => useJobsBar());
    await act(() => {
      hook.result.current.toggle();
    });
    await act(() => {
      hook.result.current.close();
      jest.setSystemTime(START + FOLD + 1);
    });
    expect(hook.result.current.phase).toBe('closed');
    expect(hook.result.current.out).toBe(false);
  });

  it('folds to closed by itself when the clock passes the whole run before the effect runs', async () => {
    const hook = renderHook(() => useJobsBar());
    await act(() => {
      hook.result.current.toggle();
      jest.setSystemTime(START + 60_000);
    });
    expect(hook.result.current.phase).toBe('closed');
    expect(hook.result.current.out).toBe(false);
  });
});
