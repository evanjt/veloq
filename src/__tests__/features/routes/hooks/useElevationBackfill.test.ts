/**
 * Scenario: Settings shows the elevation backfill's state. A run that could not
 * proceed must read differently from a run that finished, and differently again
 * from a run that finished with activities still to ask for.
 */

import { act, renderHook } from '@testing-library/react-native';

import { getEngine } from '@/shared/native/engine';
import { useElevationBackfill } from '@/features/routes/hooks/useElevationBackfill';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(),
}));

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

interface Progress {
  phase: string;
  completed: number;
  total: number;
  failed: number;
  percent: number;
}

const listeners = new Map<string, Set<() => void>>();

function engineReporting(
  progress: () => Progress | null,
  remaining: () => number | null = () => 0
) {
  return {
    // The hook reads one bundle now, and Rust withholds the count while a pass
    // is running, which is what the two calls this replaced did between them.
    getRoutesStatusData: () => {
      const p = progress();
      if (!p) return null;
      return {
        detection: null,
        elevation: p,
        elevationRemaining: p.phase === 'fetching' ? null : remaining(),
        elevationPaused: false,
        cutover: { phase: 'idle', running: false },
      };
    },
    subscribe: (event: string, callback: () => void) => {
      const forEvent = listeners.get(event) ?? new Set<() => void>();
      forEvent.add(callback);
      listeners.set(event, forEvent);
      return () => forEvent.delete(callback);
    },
  } as unknown as ReturnType<typeof getEngine>;
}

/** Stands in for the phase transition Rust announces off the JS thread. */
async function announce(event: string) {
  await act(() => {
    listeners.get(event)?.forEach((listener) => listener());
  });
}

function progress(phase: string, over: Partial<Progress> = {}): Progress {
  return { phase, completed: 0, total: 0, failed: 0, percent: 0, ...over };
}

describe('useElevationBackfill', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    listeners.clear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reads idle when no run has happened', async () => {
    mockGetEngine.mockReturnValue(engineReporting(() => progress('idle')));

    const { result } = await renderHook(() => useElevationBackfill());

    expect(result.current.phase).toBe('idle');
    expect(result.current.isRunning).toBe(false);
  });

  it('reports a live count while fetching', async () => {
    mockGetEngine.mockReturnValue(
      engineReporting(() => progress('fetching', { completed: 12, total: 40 }))
    );

    const { result } = await renderHook(() => useElevationBackfill());

    expect(result.current).toMatchObject({
      phase: 'fetching',
      completed: 12,
      total: 40,
      isRunning: true,
    });
  });

  it('follows the count as the run advances', async () => {
    let completed = 1;
    mockGetEngine.mockReturnValue(
      engineReporting(() => progress('fetching', { completed, total: 40 }))
    );

    const { result } = await renderHook(() => useElevationBackfill());
    completed = 7;
    await act(() => {
      jest.advanceTimersByTime(1500);
    });

    expect(result.current.completed).toBe(7);
  });

  it.each([
    ['complete', { completed: 40, total: 40 }],
    ['partial', { completed: 40, total: 40, failed: 3 }],
    ['failed', {}],
    ['paused', { completed: 20, total: 40 }],
  ])('reports the %s terminal state as itself', async (phase, over) => {
    mockGetEngine.mockReturnValue(engineReporting(() => progress(phase, over)));

    const { result } = await renderHook(() => useElevationBackfill());

    expect(result.current.phase).toBe(phase);
    expect(result.current.isRunning).toBe(false);
  });

  it('never reports a failed run as a finished one', async () => {
    mockGetEngine.mockReturnValue(
      engineReporting(() => progress('failed', { completed: 40, total: 40 }))
    );

    const { result } = await renderHook(() => useElevationBackfill());

    expect(result.current.phase).not.toBe('complete');
    expect(result.current.phase).not.toBe('partial');
    expect(result.current.phase).toBe('failed');
  });

  it('keeps the retry count of a partial run', async () => {
    mockGetEngine.mockReturnValue(
      engineReporting(() => progress('partial', { completed: 40, total: 40, failed: 5 }))
    );

    const { result } = await renderHook(() => useElevationBackfill());

    expect(result.current.failed).toBe(5);
  });

  it('treats an unknown phase as idle rather than as a finished run', async () => {
    mockGetEngine.mockReturnValue(engineReporting(() => progress('detecting')));

    const { result } = await renderHook(() => useElevationBackfill());

    expect(result.current.phase).toBe('idle');
  });

  it('reads idle when the engine is unavailable', async () => {
    mockGetEngine.mockReturnValue(null);

    const { result } = await renderHook(() => useElevationBackfill());

    expect(result.current.phase).toBe('idle');
  });

  vaultIt('stops polling once unmounted', async () => {
    const read = jest.fn(() => progress('fetching', { completed: 1, total: 2 }));
    mockGetEngine.mockReturnValue(engineReporting(read));

    const { unmount } = await renderHook(() => useElevationBackfill());
    await unmount();
    const callsAtUnmount = read.mock.calls.length;
    await act(() => {
      jest.advanceTimersByTime(2000);
    });

    expect(read).toHaveBeenCalledTimes(callsAtUnmount);
  });

  vaultIt('makes no engine calls while nothing is running', async () => {
    const read = jest.fn(() => progress('idle'));
    mockGetEngine.mockReturnValue(engineReporting(read));

    await renderHook(() => useElevationBackfill());
    const callsAtMount = read.mock.calls.length;
    await act(() => {
      jest.advanceTimersByTime(10_000);
    });

    expect(callsAtMount).toBe(1);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('reads the snapshot when the engine announces a phase', async () => {
    let phase = 'idle';
    mockGetEngine.mockReturnValue(
      engineReporting(() => progress(phase, { completed: 0, total: 12 }))
    );

    const { result } = await renderHook(() => useElevationBackfill());
    expect(result.current.isRunning).toBe(false);

    phase = 'fetching';
    await announce('backfillPhase');

    expect(result.current).toMatchObject({ phase: 'fetching', total: 12, isRunning: true });
  });

  vaultIt('stops reading once the run reaches a terminal phase', async () => {
    let phase = 'fetching';
    const read = jest.fn(() => progress(phase, { completed: 3, total: 12 }));
    mockGetEngine.mockReturnValue(engineReporting(read));

    const { result } = await renderHook(() => useElevationBackfill());
    phase = 'complete';
    await announce('backfillPhase');
    expect(result.current.phase).toBe('complete');

    const callsAtSettle = read.mock.calls.length;
    await act(() => {
      jest.advanceTimersByTime(10_000);
    });

    expect(read).toHaveBeenCalledTimes(callsAtSettle);
  });

  vaultIt('hears nothing more once unmounted', async () => {
    const read = jest.fn(() => progress('idle'));
    mockGetEngine.mockReturnValue(engineReporting(read));

    const { unmount } = await renderHook(() => useElevationBackfill());
    await unmount();
    const callsAtUnmount = read.mock.calls.length;
    await announce('backfillPhase');

    expect(read).toHaveBeenCalledTimes(callsAtUnmount);
  });

  /**
   * Scenario: the poll is armed while a pass runs, and the only thing that
   * disarms it is the announce path. A pass that ends without an announcement,
   * or an engine that stops answering, leaves the interval running against a
   * state that already reads idle.
   *
   * Expected behaviour: the tick that finds the run over is the tick that
   * stops the polling. The state settling and the poll stopping are the same
   * event, not two.
   */
  it('stops polling once a tick finds the run over', async () => {
    let reads = 0;
    let running = true;
    mockGetEngine.mockReturnValue(
      engineReporting(() => {
        reads += 1;
        return running
          ? { phase: 'fetching', completed: 1, total: 10, failed: 0, percent: 10 }
          : { phase: 'complete', completed: 10, total: 10, failed: 0, percent: 100 };
      })
    );

    const { result } = await renderHook(() => useElevationBackfill());
    expect(result.current.isRunning).toBe(true);

    running = false;
    await act(() => {
      jest.advanceTimersByTime(1500);
    });
    expect(result.current.isRunning).toBe(false);

    const settled = reads;
    await act(() => {
      jest.advanceTimersByTime(10_000);
    });

    expect(reads).toBe(settled);
  });

  /** An engine that cannot answer reads as idle, and that stops the poll too. */
  it('stops polling when the reads stop answering', async () => {
    let reads = 0;
    let throwing = false;
    mockGetEngine.mockReturnValue(
      engineReporting(() => {
        reads += 1;
        if (throwing) throw new Error('engine gone');
        return { phase: 'fetching', completed: 1, total: 10, failed: 0, percent: 10 };
      })
    );

    const { result } = await renderHook(() => useElevationBackfill());
    expect(result.current.isRunning).toBe(true);

    throwing = true;
    await act(() => {
      jest.advanceTimersByTime(1500);
    });
    expect(result.current.isRunning).toBe(false);

    const settled = reads;
    await act(() => {
      jest.advanceTimersByTime(10_000);
    });

    expect(reads).toBe(settled);
  });
});

/**
 * At rest the phase is `idle` on every launch, because it is a process-global
 * that only a pass moves. The outstanding count is the durable fact, and
 * nothing read it.
 */
describe('useElevationBackfill outstanding count', () => {
  it('reads the count at rest', async () => {
    mockGetEngine.mockReturnValue(
      engineReporting(
        () => progress('idle'),
        () => 12
      )
    );

    const { result } = await renderHook(() => useElevationBackfill());

    expect(result.current.phase).toBe('idle');
    expect(result.current.remaining).toBe(12);
  });

  it('reads zero as zero, not as unknown', async () => {
    mockGetEngine.mockReturnValue(
      engineReporting(
        () => progress('idle'),
        () => 0
      )
    );

    const { result } = await renderHook(() => useElevationBackfill());

    expect(result.current.remaining).toBe(0);
  });

  it('reads null when the engine cannot answer', async () => {
    mockGetEngine.mockReturnValue(
      engineReporting(
        () => progress('idle'),
        () => null
      )
    );

    const { result } = await renderHook(() => useElevationBackfill());

    expect(result.current.remaining).toBeNull();
  });

  it('reads null with no engine at all', async () => {
    mockGetEngine.mockReturnValue(undefined as unknown as ReturnType<typeof getEngine>);

    const { result } = await renderHook(() => useElevationBackfill());

    expect(result.current.remaining).toBeNull();
  });

  it('does not count during a live pass, which reports its own progress', async () => {
    const remaining = jest.fn(() => 12);
    mockGetEngine.mockReturnValue(
      engineReporting(() => progress('fetching', { completed: 3, total: 20 }), remaining)
    );

    const { result } = await renderHook(() => useElevationBackfill());

    expect(result.current.phase).toBe('fetching');
    expect(result.current.remaining).toBeNull();
    expect(remaining).not.toHaveBeenCalled();
  });

  it('re-counts when a pass announces it has finished', async () => {
    let phase = 'fetching';
    let left = 12;
    mockGetEngine.mockReturnValue(
      engineReporting(
        () => progress(phase, { completed: 12, total: 12 }),
        () => left
      )
    );

    const { result } = await renderHook(() => useElevationBackfill());
    expect(result.current.remaining).toBeNull();

    phase = 'idle';
    left = 0;
    await announce('backfillPhase');

    expect(result.current.remaining).toBe(0);
  });
});
