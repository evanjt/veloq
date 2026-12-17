import { act, renderHook } from '@testing-library/react-native';
import { isRetryableStart, FfiStartOutcome, type StartVerdict } from 'veloqrs';
import { useSectionRescan } from '@/features/routes/hooks/useSectionRescan';
import { DETECTION_FOREGROUND_MS } from '@/features/routes/lib/detectionRun';
import { getEngine } from '@/shared/native/engine';

/**
 * Scenario: a detect started on one screen has to stay visible after the user
 * navigates away, which is what the preview's Keep does.
 * Expected behaviour: mounting the hook while a run holds the slot adopts it
 * and reports its progress, and publishes no before/after it never measured.
 */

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

let focusCallback: (() => void) | null = null;

jest.mock('expo-router', () => {
  const { useEffect } = require('react');
  return {
    ...jest.requireActual('expo-router'),
    useFocusEffect: (cb: () => void) => {
      focusCallback = cb;
      useEffect(() => cb(), [cb]);
    },
  };
});

const mockedGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const listeners: Record<string, () => void> = {};

function announceDetectionApplied() {
  listeners.detectionApplied?.();
}

function engineWith(overrides: Record<string, unknown> = {}) {
  const engine = {
    subscribe: jest.fn((event: string, listener: () => void) => {
      listeners[event] = listener;
      return () => delete listeners[event];
    }),
    pollSectionDetection: jest.fn(() => 'idle'),
    pollSectionDetectionRun: jest.fn((_run: number) => ({ run: 1, status: 'idle' })),
    getSectionDetectionProgress: jest.fn(() => null),
    getSectionCount: jest.fn(() => 7),
    startSectionDetection: jest.fn(() => FfiStartOutcome.Started),
    forceRedetectSections: jest.fn(() => FfiStartOutcome.Started),
    ...overrides,
  };
  engine.pollSectionDetectionRun = jest.fn((run: number) => ({
    run: run || 1,
    status: engine.pollSectionDetection(),
  }));
  return engine;
}

describe('adopting a detect that is already running', () => {
  const progress = { phase: 'analyzing', completed: 3, total: 10, percent: 30 };
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    for (const key of Object.keys(listeners)) delete listeners[key];
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('picks up a run in flight at mount', async () => {
    const engine = engineWith({
      pollSectionDetection: jest.fn(() => 'running'),
      getSectionDetectionProgress: jest.fn(() => progress),
    });
    mockedGetEngine.mockReturnValue(engine as never);

    const { result } = await renderHook(() => useSectionRescan());

    expect(result.current.isScanning).toBe(true);

    await act(() => {
      jest.advanceTimersByTime(500);
    });

    expect(result.current.progress?.percent).toBe(30);
  });

  it('publishes no result for a run it did not start', async () => {
    const poll = jest.fn(() => 'running');
    mockedGetEngine.mockReturnValue(
      engineWith({
        pollSectionDetection: poll,
        getSectionDetectionProgress: jest.fn(() => progress),
      }) as never
    );

    const { result } = await renderHook(() => useSectionRescan());

    poll.mockReturnValue('complete');
    await act(async () => {
      announceDetectionApplied();
    });

    expect(result.current.isScanning).toBe(false);
    expect(result.current.result).toBeNull();
  });

  it('adopts a run that starts while the screen is idle, when focus returns', async () => {
    const poll = jest.fn(() => 'idle');
    const engine = engineWith({
      pollSectionDetection: poll,
      getSectionDetectionProgress: jest.fn(() => progress),
    });
    engine.getSectionDetectionProgress.mockReturnValue(null as never);
    mockedGetEngine.mockReturnValue(engine as never);

    const { result } = await renderHook(() => useSectionRescan());
    expect(result.current.isScanning).toBe(false);

    poll.mockReturnValue('running');
    engine.getSectionDetectionProgress.mockReturnValue(progress as never);
    await act(() => {
      focusCallback?.();
    });

    expect(result.current.isScanning).toBe(true);
    expect(result.current.result).toBeNull();
  });

  vaultIt('adopts nothing when the engine is idle', async () => {
    mockedGetEngine.mockReturnValue(engineWith() as never);

    const { result } = await renderHook(() => useSectionRescan());

    expect(result.current.isScanning).toBe(false);
    expect(result.current.progress).toBeNull();
  });

  it('still reports before and after for a run it started itself', async () => {
    const poll = jest.fn(() => 'running');
    mockedGetEngine.mockReturnValue(engineWith({ pollSectionDetection: poll }) as never);

    const { result } = await renderHook(() => useSectionRescan());

    await act(() => {
      result.current.forceRescan();
    });
    poll.mockReturnValue('complete');
    await act(async () => {
      announceDetectionApplied();
    });

    expect(result.current.result).toEqual({ before: 7, after: 7 });
  });

  it('publishes no before and after when a section count could not be read', async () => {
    const poll = jest.fn(() => 'running');
    const getSectionCount = jest
      .fn()
      .mockReturnValueOnce(7)
      .mockImplementation(() => {
        throw { tag: 'Database', inner: { msg: 'poisoned' } };
      });
    mockedGetEngine.mockReturnValue(
      engineWith({ pollSectionDetection: poll, getSectionCount }) as never
    );

    const { result } = await renderHook(() => useSectionRescan());

    await act(() => {
      result.current.forceRescan();
    });
    poll.mockReturnValue('complete');
    await act(async () => {
      announceDetectionApplied();
    });

    expect(result.current.isScanning).toBe(false);
    expect(result.current.result).toBeNull();
  });

  it('does not take a failed result when another screen mounts', async () => {
    const poll = jest.fn().mockReturnValue('running');
    const getProgress = jest.fn().mockReturnValueOnce(progress).mockReturnValue(null);
    const engine = engineWith({
      pollSectionDetection: poll,
      getSectionDetectionProgress: getProgress,
    });
    mockedGetEngine.mockReturnValue(engine as never);

    const firstScreen = await renderHook(() => useSectionRescan());
    expect(firstScreen.result.current.isScanning).toBe(true);
    const pollsBeforeSecondMount = poll.mock.calls.length;

    poll.mockReturnValueOnce('error').mockReturnValue('idle');
    const secondScreen = await renderHook(() => useSectionRescan());
    expect(poll).toHaveBeenCalledTimes(pollsBeforeSecondMount);
    await act(async () => {
      announceDetectionApplied();
    });

    expect(firstScreen.result.current.failed).toBe(true);
    expect(firstScreen.result.current.result).toBeNull();
    await secondScreen.unmount();
    await firstScreen.unmount();
  });
});

/**
 * Scenario: the rescan screen used to tick `pollSectionDetection` every
 * 500 ms, and the tick that saw completion ran the catalogue apply.
 * Expected behaviour: completion arrives on `detectionApplied`, and the timer
 * that remains reads progress alone.
 */
describe('following a rescan without draining the worker', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    for (const key of Object.keys(listeners)) delete listeners[key];
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  vaultIt('reads only progress on the timer', async () => {
    const engine = engineWith({
      pollSectionDetection: jest.fn(() => 'running'),
      getSectionDetectionProgress: jest.fn(() => ({
        phase: 'analyzing',
        completed: 3,
        total: 10,
        percent: 30,
      })),
    });
    mockedGetEngine.mockReturnValue(engine as never);

    const { result } = await renderHook(() => useSectionRescan());
    await act(() => {
      result.current.rescan();
    });
    const pollsAtStart = engine.pollSectionDetection.mock.calls.length;

    await act(() => {
      jest.advanceTimersByTime(2000);
    });

    expect(engine.pollSectionDetection).toHaveBeenCalledTimes(pollsAtStart);
    expect(engine.getSectionDetectionProgress).toHaveBeenCalled();
    expect(result.current.progress?.percent).toBe(30);
  });

  it('settles on the event and reports what the rescan changed', async () => {
    const engine = engineWith({ pollSectionDetection: jest.fn(() => 'running') });
    mockedGetEngine.mockReturnValue(engine as never);

    const { result } = await renderHook(() => useSectionRescan());
    await act(() => {
      result.current.rescan();
    });
    expect(result.current.isScanning).toBe(true);

    engine.pollSectionDetection.mockReturnValue('complete');
    await act(async () => {
      announceDetectionApplied();
    });

    expect(result.current.isScanning).toBe(false);
    expect(result.current.result).toEqual({ before: 7, after: 7 });
  });

  it('ends the run on screen when the worker dies', async () => {
    const engine = engineWith({ pollSectionDetection: jest.fn(() => 'running') });
    mockedGetEngine.mockReturnValue(engine as never);

    const { result } = await renderHook(() => useSectionRescan());
    await act(() => {
      result.current.rescan();
    });

    engine.pollSectionDetection.mockReturnValue('error');
    await act(async () => {
      announceDetectionApplied();
    });

    expect(result.current.failed).toBe(true);
    expect(result.current.isScanning).toBe(false);
  });
});

/**
 * Scenario: a rescan the engine refuses used to answer `false` whether a run
 * already held the slot, the elevation backfill held detection, or the engine
 * was not open yet.
 * Expected behaviour: the verdict reaches the caller intact, so a screen can
 * tell the refusals that lift from the one that does not, and no refusal starts
 * the poll.
 */
describe('a refused rescan says why', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    for (const key of Object.keys(listeners)) delete listeners[key];
  });

  it('passes the engine refusal through rather than flattening it', async () => {
    const engine = engineWith({
      startSectionDetection: jest.fn(() => FfiStartOutcome.Busy),
      forceRedetectSections: jest.fn(() => FfiStartOutcome.Held),
    });
    mockedGetEngine.mockReturnValue(engine as never);

    const { result } = await renderHook(() => useSectionRescan());

    let started: StartVerdict = FfiStartOutcome.Started;
    await act(() => {
      started = result.current.rescan();
    });
    expect(started).toBe(FfiStartOutcome.Busy);
    expect(isRetryableStart(started)).toBe(true);
    expect(result.current.isScanning).toBe(false);

    await act(() => {
      started = result.current.forceRescan();
    });
    expect(started).toBe(FfiStartOutcome.Held);
    expect(result.current.isScanning).toBe(false);
  });

  it('says it was early, not refused, when no engine is open', async () => {
    mockedGetEngine.mockReturnValue(null);

    const { result } = await renderHook(() => useSectionRescan());

    let started: StartVerdict = FfiStartOutcome.Started;
    await act(() => {
      started = result.current.rescan();
    });
    expect(started).toBe(FfiStartOutcome.NotReady);
    expect(isRetryableStart(started)).toBe(true);
  });
});

/**
 * Scenario: the athlete taps rescan and the engine refuses. Every consumer of
 * this hook used to drop the verdict on the floor, so the screen showed
 * nothing at all.
 *
 * Expected behaviour: the refusal is held as state the screen can render, it
 * names the reason, and it is cleared by the next attempt and by clearResult.
 */
describe('a refusal the screen can show', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    for (const key of Object.keys(listeners)) delete listeners[key];
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('holds the refusal until something clears it', async () => {
    const engine = engineWith({
      startSectionDetection: jest.fn(() => FfiStartOutcome.NotConfigured),
    });
    mockedGetEngine.mockReturnValue(engine as never);

    const { result } = await renderHook(() => useSectionRescan());
    expect(result.current.refusal).toBeNull();

    await act(() => {
      result.current.rescan();
    });
    expect(result.current.refusal).toBe(FfiStartOutcome.NotConfigured);

    await act(() => {
      result.current.clearResult();
    });
    expect(result.current.refusal).toBeNull();
  });

  vaultIt('drops the refusal the moment a rescan starts', async () => {
    const startSectionDetection = jest
      .fn()
      .mockReturnValueOnce(FfiStartOutcome.Busy)
      .mockReturnValue(FfiStartOutcome.Started);
    const engine = engineWith({ startSectionDetection });
    mockedGetEngine.mockReturnValue(engine as never);

    const { result } = await renderHook(() => useSectionRescan());
    await act(() => {
      result.current.rescan();
    });
    expect(result.current.refusal).toBe(FfiStartOutcome.Busy);

    // Read inside the same turn as the start: awaiting the act lets the first
    // status poll land, and the scan this asserts on is then already over.
    void act(() => {
      result.current.rescan();
    });
    expect(result.current.refusal).toBeNull();
    expect(result.current.isScanning).toBe(true);
  });

  vaultIt('records the force path refusal too', async () => {
    const engine = engineWith({
      forceRedetectSections: jest.fn(() => FfiStartOutcome.Held),
    });
    mockedGetEngine.mockReturnValue(engine as never);

    const { result } = await renderHook(() => useSectionRescan());
    await act(() => {
      result.current.forceRescan();
    });
    expect(result.current.refusal).toBe(FfiStartOutcome.Held);
  });

  vaultIt('records being early as a refusal the screen can name', async () => {
    mockedGetEngine.mockReturnValue(null);

    const { result } = await renderHook(() => useSectionRescan());
    await act(() => {
      result.current.rescan();
    });
    expect(result.current.refusal).toBe(FfiStartOutcome.NotReady);
  });
});

/**
 * Scenario: the run's end comes from the `detectionApplied` announcement and,
 * where events are not live, from a status poll. Neither is guaranteed: the
 * observer is deliberately withheld when the binding checksum check throws, so
 * on a build whose library is out of step with its bindings this path has no
 * event at all.
 *
 * Expected behaviour: the follow stops at the one foreground budget and says
 * the run is still going. Only an outcome the engine itself reported reads as
 * a failure.
 */
describe('a rescan that is never told it ended', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    for (const key of Object.keys(listeners)) delete listeners[key];
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  async function scanning() {
    const engine = engineWith({ pollSectionDetection: jest.fn(() => 'running') });
    mockedGetEngine.mockReturnValue(engine as never);
    const hook = await renderHook(() => useSectionRescan());
    await act(() => {
      hook.result.current.rescan();
    });
    expect(hook.result.current.isScanning).toBe(true);
    return hook;
  }

  it('stops following at the foreground budget and says the run is still going', async () => {
    const { result } = await scanning();
    expect(result.current.stillRunning).toBe(false);

    await act(async () => {
      jest.advanceTimersByTime(DETECTION_FOREGROUND_MS);
    });

    expect(result.current.stillRunning).toBe(true);
    expect(result.current.failed).toBe(false);
    expect(result.current.isScanning).toBe(false);
    expect(result.current.progress).toBeNull();
  });

  it('calls a run failed only when the engine said so', async () => {
    const engine = engineWith({ pollSectionDetection: jest.fn(() => 'running') });
    mockedGetEngine.mockReturnValue(engine as never);
    const hook = await renderHook(() => useSectionRescan());
    await act(() => {
      hook.result.current.rescan();
    });

    engine.pollSectionDetection.mockReturnValue('error');
    await act(async () => {
      listeners.detectionApplied?.();
    });

    expect(hook.result.current.failed).toBe(true);
    expect(hook.result.current.stillRunning).toBe(false);
  });

  it('does not report the cap as a rescan that changed nothing', async () => {
    const { result } = await scanning();

    await act(async () => {
      jest.advanceTimersByTime(DETECTION_FOREGROUND_MS);
    });

    expect(result.current.result).toBeNull();
  });

  vaultIt('clears the still-running notice when the next run starts', async () => {
    const { result } = await scanning();

    await act(async () => {
      jest.advanceTimersByTime(DETECTION_FOREGROUND_MS);
    });
    expect(result.current.stillRunning).toBe(true);

    await act(() => {
      result.current.rescan();
    });

    expect(result.current.stillRunning).toBe(false);
  });

  vaultIt('stops following once the hook goes away', async () => {
    const engine = engineWith({ pollSectionDetection: jest.fn(() => 'running') });
    mockedGetEngine.mockReturnValue(engine as never);
    const { result, unmount } = await renderHook(() => useSectionRescan());
    await act(() => {
      result.current.rescan();
    });

    const readsAtUnmount = engine.getSectionDetectionProgress.mock.calls.length;
    await unmount();
    await act(() => {
      jest.advanceTimersByTime(DETECTION_FOREGROUND_MS);
    });

    expect(engine.getSectionDetectionProgress.mock.calls.length).toBe(readsAtUnmount);
  });
});

/**
 * Scenario: the before and after counts around a rescan are read from the
 * engine on every tap.
 *
 * Expected behaviour: they come from the SQL count, not from loading every
 * section summary to read a total off the result.
 */
describe('counting sections around a rescan', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    for (const key of Object.keys(listeners)) delete listeners[key];
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  vaultIt('reads the count without loading any summaries', async () => {
    const getSectionCount = jest.fn(() => 7);
    const getFilteredSectionSummaries = jest.fn(() => ({ totalCount: 7 }));
    const engine = engineWith({ getSectionCount, getFilteredSectionSummaries });
    mockedGetEngine.mockReturnValue(engine as never);

    const { result } = await renderHook(() => useSectionRescan());

    await act(() => {
      result.current.rescan();
    });

    expect(getSectionCount).toHaveBeenCalled();
    expect(getFilteredSectionSummaries).not.toHaveBeenCalled();
  });

  vaultIt('reports zero rather than throwing when the count fails', async () => {
    const engine = engineWith({
      getSectionCount: jest.fn(() => {
        throw new Error('engine is gone');
      }),
    });
    mockedGetEngine.mockReturnValue(engine as never);

    const { result } = await renderHook(() => useSectionRescan());

    await expect(
      (async () =>
        act(() => {
          result.current.rescan();
        }))()
    ).resolves.not.toThrow();
  });
});

/**
 * Scenario: the screen regains focus while a run is live, and that run is the
 * hook's own rescan or one started elsewhere. Each focus used to start another
 * follow of the same run, and the follows shared one adoption flag.
 * Expected behaviour: one follow watches a run at a time, so the progress is
 * read once per tick, and a run this hook did not start publishes no before and
 * after even when focus returns twice.
 */
describe('one follow per run', () => {
  let announcers: Set<() => void>;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    announcers = new Set();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function engineAnnouncing(overrides: Record<string, unknown> = {}) {
    return engineWith({
      subscribe: jest.fn((event: string, listener: () => void) => {
        if (event === 'detectionApplied') announcers.add(listener);
        return () => announcers.delete(listener);
      }),
      ...overrides,
    });
  }

  function announce() {
    for (const listener of [...announcers]) listener();
  }

  it('reads progress once per tick when focus returns during the hook own rescan', async () => {
    const engine = engineAnnouncing({
      pollSectionDetection: jest.fn(() => 'running'),
      getSectionDetectionProgress: jest.fn(() => ({
        phase: 'analyzing',
        completed: 3,
        total: 10,
        percent: 30,
      })),
    });
    mockedGetEngine.mockReturnValue(engine as never);

    const { result } = await renderHook(() => useSectionRescan());
    await act(() => {
      result.current.rescan();
    });
    await act(() => {
      focusCallback?.();
    });

    const readsBeforeTick = engine.getSectionDetectionProgress.mock.calls.length;
    await act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(engine.getSectionDetectionProgress.mock.calls.length - readsBeforeTick).toBe(1);

    engine.pollSectionDetection.mockReturnValue('complete');
    await act(async () => {
      announce();
    });

    expect(result.current.isScanning).toBe(false);
    expect(result.current.result).toEqual({ before: 7, after: 7 });
  });

  it('publishes no before and after for an external run when focus returns twice', async () => {
    const engine = engineAnnouncing({ pollSectionDetection: jest.fn(() => 'idle') });
    mockedGetEngine.mockReturnValue(engine as never);

    const { result } = await renderHook(() => useSectionRescan());
    await act(() => {
      result.current.rescan();
    });
    engine.pollSectionDetection.mockReturnValue('complete');
    await act(async () => {
      announce();
    });
    expect(result.current.result).toEqual({ before: 7, after: 7 });

    act(() => {
      result.current.clearResult();
    });
    engine.getSectionCount.mockReturnValue(9);
    engine.pollSectionDetection.mockReturnValue('running');
    engine.getSectionDetectionProgress.mockReturnValue({
      phase: 'analyzing',
      completed: 1,
      total: 10,
      percent: 10,
    } as never);
    await act(() => {
      focusCallback?.();
    });
    await act(() => {
      focusCallback?.();
    });

    engine.pollSectionDetection.mockReturnValue('complete');
    await act(async () => {
      announce();
    });

    expect(result.current.isScanning).toBe(false);
    expect(result.current.result).toBeNull();
  });
});
