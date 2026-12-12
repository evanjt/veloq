/**
 * Scenario: the change card reports what the detector cutover did to this
 * user's catalogue. While the re-cut runs it must show the phase, and once
 * Rust announces the commit it must show the stored diff, including a second
 * run that replaces the first run's numbers.
 *
 * Expected behaviour: the diff is read at mount and on the announced settle,
 * never on a timer. A mounted card with nothing running makes no engine call
 * at all, and a run in flight costs the phase read alone.
 */

import { act, renderHook } from '@testing-library/react-native';

import { getEngine } from '@/shared/native/engine';
import { useCutoverSummary } from '@/features/routes/hooks/useCutoverSummary';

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
  running: boolean;
}

interface Counts {
  current: number;
  proposed: number;
  unchanged: number;
  changed: number;
  new: number;
  gone: number;
}

function counts(over: Partial<Counts> = {}): Counts {
  return { current: 0, proposed: 0, unchanged: 0, changed: 0, new: 0, gone: 0, ...over };
}

interface FakeEngine {
  announce: (event: string) => void;
  liveListeners: () => number;
  getRoutesStatusData: jest.Mock<{ cutover: Progress } | null, []>;
  getCutoverDiff: jest.Mock<Diff | null, []>;
}

interface Diff {
  counts: Counts;
  settingsReset?: SettingsReset | null;
}

type SettingsValues = Record<
  | 'proximityThreshold'
  | 'minSectionLength'
  | 'maxSectionLength'
  | 'minActivities'
  | 'divergenceThreshold',
  number
>;

interface SettingsReset {
  previous: SettingsValues;
  current: SettingsValues;
}

const RESET: SettingsReset = {
  previous: {
    proximityThreshold: 100,
    minSectionLength: 50,
    maxSectionLength: 200000,
    minActivities: 3,
    divergenceThreshold: 0.1,
  },
  current: {
    proximityThreshold: 200,
    minSectionLength: 150,
    maxSectionLength: 200000,
    minActivities: 2,
    divergenceThreshold: 0.15,
  },
};

function engine(progress: () => Progress | null, diff: () => Diff | null) {
  const listeners = new Map<string, Set<() => void>>();
  return {
    announce: (event: string) =>
      act(() => {
        listeners.get(event)?.forEach((cb) => cb());
      }),
    liveListeners: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
    // One status read carries the phase now, so the mock counts ticks the
    // same way: one call a tick, whoever is following.
    getRoutesStatusData: jest.fn(() => {
      const cutover = progress();
      return cutover
        ? {
            detection: null,
            elevation: { phase: 'idle', completed: 0, total: 0, failed: 0, percent: 0 },
            elevationRemaining: 0,
            elevationPaused: false,
            cutover,
          }
        : null;
    }),
    getCutoverDiff: jest.fn(diff),
    subscribe: jest.fn((event: string, cb: () => void) => {
      const set = listeners.get(event) ?? new Set<() => void>();
      listeners.set(event, set);
      set.add(cb);
      return () => set.delete(cb);
    }),
  } as unknown as FakeEngine;
}

function mount(fake: FakeEngine) {
  mockGetEngine.mockReturnValue(fake as unknown as ReturnType<typeof getEngine>);
  return renderHook(() => useCutoverSummary());
}

const POLL_INTERVAL_MS = 500;
const TICKS = 20;

async function advance(ticks = TICKS) {
  await act(() => {
    jest.advanceTimersByTime(ticks * POLL_INTERVAL_MS);
  });
}

describe('useCutoverSummary', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  vaultIt('reports no engine as idle with no counts', async () => {
    mockGetEngine.mockReturnValue(null);
    const { result } = await renderHook(() => useCutoverSummary());
    expect(result.current).toEqual({
      phase: 'idle',
      isRunning: false,
      counts: null,
      countsOwed: false,
      settingsReset: null,
      sawRun: false,
    });
  });

  it('reports the phase while the re-cut runs and withholds the counts', async () => {
    const stored = counts({ current: 40, proposed: 42, changed: 3, new: 2 });
    const { result } = await mount(
      engine(
        () => ({ phase: 'detecting', running: true }),
        () => ({ counts: stored })
      )
    );
    expect(result.current.phase).toBe('detecting');
    expect(result.current.isRunning).toBe(true);
    expect(result.current.counts).toBeNull();
  });

  it('picks up the counts when the engine announces the settle', async () => {
    let phase = 'diffing';
    let running = true;
    const stored = counts({
      current: 38,
      proposed: 40,
      unchanged: 34,
      changed: 2,
      new: 4,
      gone: 2,
    });
    const fake = engine(
      () => ({ phase, running }),
      () => ({ counts: stored })
    );
    const { result } = await mount(fake);
    expect(result.current.counts).toBeNull();

    phase = 'complete';
    running = false;
    fake.announce('cutoverSettled');

    expect(result.current.isRunning).toBe(false);
    expect(result.current.counts).toEqual(stored);
  });

  it('replaces the first run numbers when a second run settles', async () => {
    let phase = 'detecting';
    let running = true;
    let stored = counts({ current: 10, proposed: 11, new: 1 });
    const fake = engine(
      () => ({ phase, running }),
      () => ({ counts: stored })
    );
    const { result } = await mount(fake);
    expect(result.current.counts).toBeNull();

    phase = 'complete';
    running = false;
    fake.announce('cutoverSettled');
    expect(result.current.counts?.current).toBe(10);

    stored = counts({ current: 11, proposed: 20, new: 9 });
    fake.announce('cutoverSettled');
    expect(result.current.counts).toEqual(stored);
  });

  it('carries the settings reset with the counts and withholds it while a run is in flight', async () => {
    let phase = 'detecting';
    let running = true;
    const fake = engine(
      () => ({ phase, running }),
      () => ({ counts: counts({ current: 4, proposed: 4 }), settingsReset: RESET })
    );
    const { result } = await mount(fake);
    expect(result.current.settingsReset).toBeNull();

    phase = 'complete';
    running = false;
    fake.announce('cutoverSettled');
    expect(result.current.settingsReset).toEqual(RESET);

    phase = 'detecting';
    running = true;
    fake.announce('cutoverSettled');
    expect(result.current.settingsReset).toBeNull();
  });

  vaultIt('reads a settled run without a reset as none', async () => {
    const { result } = await mount(
      engine(
        () => ({ phase: 'complete', running: false }),
        () => ({ counts: counts({ current: 4, proposed: 4 }), settingsReset: null })
      )
    );
    expect(result.current.counts).not.toBeNull();
    expect(result.current.settingsReset).toBeNull();
  });

  it('reads a staged diff, carrying no counts, as counts still owed', async () => {
    const { result } = await mount(
      engine(
        () => ({ phase: 'complete', running: false }),
        () => ({ counts: null, countsOwed: true, settingsReset: null }) as unknown as Diff
      )
    );
    expect(result.current.counts).toBeNull();
    expect(result.current.countsOwed).toBe(true);
  });

  it('owes no counts once they are stored, and none when no diff is', async () => {
    const stored = await mount(
      engine(
        () => ({ phase: 'complete', running: false }),
        () => ({ counts: counts({ current: 4, proposed: 4 }), settingsReset: null })
      )
    );
    expect(stored.result.current.countsOwed).toBe(false);

    const none = await mount(
      engine(
        () => ({ phase: 'idle', running: false }),
        () => null
      )
    );
    expect(none.result.current.countsOwed).toBe(false);
  });

  it('treats an unknown phase as idle', async () => {
    const { result } = await mount(
      engine(
        () => ({ phase: 'reticulating', running: false }),
        () => null
      )
    );
    expect(result.current.phase).toBe('idle');
  });

  it('survives a diff the engine cannot give and a progress call that throws', async () => {
    const { result: noDiff } = await mount(
      engine(
        () => ({ phase: 'complete', running: false }),
        () => null
      )
    );
    expect(noDiff.current.counts).toBeNull();
    expect(noDiff.current.phase).toBe('complete');

    const { result: thrown } = await mount(
      engine(
        () => {
          throw new Error('worker died');
        },
        () => null
      )
    );
    expect(thrown.current).toEqual({
      phase: 'idle',
      isRunning: false,
      counts: null,
      countsOwed: false,
      settingsReset: null,
      sawRun: false,
    });
  });

  vaultIt('makes no engine call on a timer while nothing is running', async () => {
    const fake = engine(
      () => ({ phase: 'idle', running: false }),
      () => ({ counts: counts({ current: 4, proposed: 6 }) })
    );
    await mount(fake);
    const progressAtMount = fake.getRoutesStatusData.mock.calls.length;
    const diffAtMount = fake.getCutoverDiff.mock.calls.length;

    await advance();

    expect(fake.getRoutesStatusData.mock.calls.length).toBe(progressAtMount);
    expect(fake.getCutoverDiff.mock.calls.length).toBe(diffAtMount);
  });

  vaultIt('follows the phase of a run in flight without reading the diff', async () => {
    let phase = 'draining';
    const fake = engine(
      () => ({ phase, running: true }),
      () => ({ counts: counts({ current: 4, proposed: 6 }) })
    );
    const { result } = await mount(fake);
    const diffAtMount = fake.getCutoverDiff.mock.calls.length;

    phase = 'detecting';
    await advance(1);
    expect(result.current.phase).toBe('detecting');

    await advance();
    expect(fake.getCutoverDiff.mock.calls.length).toBe(diffAtMount);
  });

  vaultIt('stops reading once a run gives up the slot', async () => {
    let running = true;
    const fake = engine(
      () => ({ phase: running ? 'detecting' : 'idle', running }),
      () => null
    );
    await mount(fake);

    running = false;
    await advance(1);
    const afterSettle = fake.getRoutesStatusData.mock.calls.length;

    await advance();
    expect(fake.getRoutesStatusData.mock.calls.length).toBe(afterSettle);
  });

  it('counts the announced settle as a run it saw, even mounting after the start', async () => {
    // The event only fires for a run that reached a terminal phase, so hearing
    // it is proof of a run the mount read was too late to see.
    let phase = 'idle';
    const fake = engine(
      () => ({ phase, running: false }),
      () => null
    );
    const { result } = await mount(fake);
    expect(result.current.sawRun).toBe(false);

    phase = 'failed';
    fake.announce('cutoverSettled');

    expect(result.current.sawRun).toBe(true);
    expect(result.current.phase).toBe('failed');
  });

  vaultIt('drops its subscription on unmount and reads nothing after it', async () => {
    const fake = engine(
      () => ({ phase: 'detecting', running: true }),
      () => null
    );
    const { unmount } = await mount(fake);
    const whileMounted = fake.getRoutesStatusData.mock.calls.length;

    await unmount();
    fake.announce('cutoverSettled');
    await advance();

    expect(fake.liveListeners()).toBe(0);
    expect(fake.getRoutesStatusData.mock.calls.length).toBe(whileMounted);
  });
});

/**
 * Scenario: the poll follows a run by asking the engine every 500 ms, and an
 * engine that cannot answer is not the same as a run that has not moved. A
 * destroyed engine, or a build whose library is out of step with its
 * bindings, throws on every read.
 *
 * Expected behaviour: a read that fails is an answer of its own. One or two
 * are shrugged off, because a transient failure must not end the display of a
 * run that is still going; a read that never comes back settles the run so the
 * spinner stops and the interval disarms.
 */
describe('when the engine stops answering', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function throwingAfterStart() {
    let calls = 0;
    return engine(
      () => {
        calls += 1;
        if (calls === 1) return { phase: 'detecting', running: true };
        throw new Error('engine gone');
      },
      () => null
    );
  }

  it('carries the run through a read or two that failed', async () => {
    const { result } = await mount(throwingAfterStart());
    expect(result.current.isRunning).toBe(true);

    await advance(1);

    expect(result.current.isRunning).toBe(true);
    expect(result.current.phase).toBe('detecting');
  });

  it('settles the run once the reads stop coming back', async () => {
    const { result } = await mount(throwingAfterStart());
    expect(result.current.isRunning).toBe(true);

    await advance();

    expect(result.current.isRunning).toBe(false);
    expect(result.current.phase).toBe('idle');
  });

  vaultIt('stops asking once it has settled', async () => {
    const fake = throwingAfterStart();
    await mount(fake);

    await advance();
    const asked = fake.getRoutesStatusData.mock.calls.length;
    await advance();

    expect(fake.getRoutesStatusData.mock.calls.length).toBe(asked);
  });

  /** An engine that answers `null` is the same as one that throws. */
  it('settles on a read that answers nothing at all', async () => {
    let calls = 0;
    const { result } = await mount(
      engine(
        () => {
          calls += 1;
          return calls === 1 ? { phase: 'archiving', running: true } : null;
        },
        () => null
      )
    );
    expect(result.current.isRunning).toBe(true);

    await advance();

    expect(result.current.isRunning).toBe(false);
  });

  /** A failure that comes good is not a failure. */
  it('forgets the failures once a read answers again', async () => {
    let calls = 0;
    const { result } = await mount(
      engine(
        () => {
          calls += 1;
          if (calls === 2) throw new Error('one bad read');
          return { phase: 'detecting', running: true };
        },
        () => null
      )
    );

    await advance();

    expect(result.current.isRunning).toBe(true);
  });
});
