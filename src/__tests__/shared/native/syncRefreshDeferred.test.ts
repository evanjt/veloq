/**
 * Scenario: the athlete pulls to refresh while a sync already holds the
 * exclusive slot. `syncNow()` refuses, every caller discards the answer, and
 * the gesture resolves over unchanged data.
 *
 * Expected behaviour: a refused refresh is not dropped. It runs when the slot
 * frees, so the pull the athlete made reaches intervals.icu rather than
 * redrawing what the last sync wrote.
 */

import { FfiPullTrigger, FfiSourceKind, FfiStartOutcome } from 'veloqrs';

import type { getEngine } from '@/shared/native/engine';

// One instance across `jest.resetModules()`, so the fresh copy of the module
// under test still talks to the engine each case set up.
const mockGetEngine = jest.fn();
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: mockGetEngine,
}));
const mockReadHealthConnect = jest.fn(async () => false);
jest.mock('@/features/health/lib/healthConnectRead', () => ({
  readHealthConnect: () => mockReadHealthConnect(),
}));
jest.mock('@/features/health/lib/healthConnectAvailable', () => ({
  HEALTH_CONNECT_AVAILABLE: true,
}));

/**
 * The deferral is module state, and a module holds it for the life of the
 * process. Each case gets its own copy so one pull left pending does not
 * arrive in the next.
 */
function requestSyncRefresh(): boolean {
  return (
    require('@/shared/native/syncRefresh') as typeof import('@/shared/native/syncRefresh')
  ).requestSyncRefresh();
}

type Answer = FfiStartOutcome | { outcome: FfiStartOutcome; retryAtMs?: number };

/**
 * An engine whose pull answers for intervals.icu with `answers` in turn, and
 * starts it once they run out.
 */
function engineThatRefuses(answers: Answer[], owed: FfiSourceKind[] = []) {
  const listeners: Record<string, (() => void)[]> = {};
  const pullAll = jest.fn((_trigger: FfiPullTrigger) => {
    const answer = answers.shift() ?? FfiStartOutcome.Started;
    const start = typeof answer === 'object' ? answer : { outcome: answer };
    const started = start.outcome === FfiStartOutcome.Started;
    return {
      started: started ? [FfiSourceKind.Intervals] : [],
      owed,
      refused: started ? [] : [{ kind: FfiSourceKind.Intervals, start }],
    };
  });
  // The real unsubscribe drops the listener, and a fake that only counts calls
  // leaves a retired one to fire again on the next settle.
  const unsubscribe = jest.fn();
  const engine = {
    pullAll,
    getLibrarySources: jest.fn(() => [{ kind: FfiSourceKind.HealthConnect, enabled: true }]),
    beginSourceRead: jest.fn(),
    stampSource: jest.fn(),
    subscribe: jest.fn((channel: string, listener: () => void) => {
      const forChannel = (listeners[channel] ??= []);
      forChannel.push(listener);
      return () => {
        unsubscribe();
        const at = forChannel.indexOf(listener);
        if (at >= 0) forChannel.splice(at, 1);
      };
    }),
  };
  mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
  return {
    pullAll,
    subscribe: engine.subscribe,
    unsubscribe,
    settle: () => [...(listeners.syncSettled ?? [])].forEach((listener) => listener()),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.resetModules();
});

describe('a refresh held by a cooldown that has an end time', () => {
  it('waits for nothing, since the engine resumes the work at the cooldown end', () => {
    const engine = engineThatRefuses([
      { outcome: FfiStartOutcome.Held, retryAtMs: Date.now() + 60_000 },
    ]);

    expect(requestSyncRefresh()).toBe(false);

    expect(engine.subscribe).not.toHaveBeenCalled();
  });

  it('still waits for a settle when the hold names no time', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Held]);

    requestSyncRefresh();

    expect(engine.subscribe).toHaveBeenCalledTimes(1);
  });
});

describe('a refresh refused because a sync holds the slot', () => {
  it('runs when the sync settles', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Busy]);

    expect(requestSyncRefresh()).toBe(false);
    expect(engine.pullAll).toHaveBeenCalledTimes(1);

    engine.settle();

    expect(engine.pullAll).toHaveBeenCalledTimes(2);
  });

  vaultIt('waits for the slot rather than watching every sync event', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Busy]);

    requestSyncRefresh();

    expect(engine.subscribe).toHaveBeenCalledTimes(1);
    expect(engine.subscribe).toHaveBeenCalledWith('syncSettled', expect.any(Function));
  });

  vaultIt('lets go of the listener once the deferred refresh has run', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Busy]);

    requestSyncRefresh();
    engine.settle();

    expect(engine.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('holds one deferred refresh however many times the athlete pulls', () => {
    const engine = engineThatRefuses([
      FfiStartOutcome.Busy,
      FfiStartOutcome.Busy,
      FfiStartOutcome.Busy,
    ]);

    requestSyncRefresh();
    requestSyncRefresh();
    requestSyncRefresh();
    expect(engine.subscribe).toHaveBeenCalledTimes(1);

    engine.settle();

    expect(engine.pullAll).toHaveBeenCalledTimes(4);
  });

  vaultIt('tries again on the next settle when the slot was taken first', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Busy, FfiStartOutcome.Busy]);

    requestSyncRefresh();
    engine.settle();
    expect(engine.pullAll).toHaveBeenCalledTimes(2);

    engine.settle();

    expect(engine.pullAll).toHaveBeenCalledTimes(3);
  });
});

describe('what a refresh asks the engine for', () => {
  /**
   * A foreground sync leaves the athlete profile to its age gate, so an edit
   * made on intervals.icu reaches the device within hours. The pull is the
   * athlete asking for current data now, and so is the save of a recording.
   */
  it('forces the profile, on the pull and on the retry the pull held', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Busy]);

    requestSyncRefresh();
    engine.settle();

    expect(engine.pullAll.mock.calls).toEqual([[FfiPullTrigger.Refresh], [FfiPullTrigger.Refresh]]);
  });
});

describe('a refresh that is accepted', () => {
  vaultIt('defers nothing', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Started]);

    expect(requestSyncRefresh()).toBe(false);
    expect(engine.subscribe).not.toHaveBeenCalled();
  });
});

describe('no engine', () => {
  vaultIt('is not a refusal to defer, because there is nothing to defer to', () => {
    mockGetEngine.mockReturnValue(null);

    expect(requestSyncRefresh()).toBe(false);
  });
});

describe('a refusal no wait can lift', () => {
  it('is not held, because no settle will make a missing credential appear', () => {
    const engine = engineThatRefuses([FfiStartOutcome.NotConfigured]);

    expect(requestSyncRefresh()).toBe(true);
    expect(engine.subscribe).not.toHaveBeenCalled();
  });
});

/**
 * Scenario: the athlete pulls to refresh while a sync runs, the pull is held,
 * and the account then ends under it: a sign-out, or a "Clear & Sync" that
 * wipes the library. The next settle belongs to whoever signed in after.
 *
 * Expected behaviour: the held refresh goes with the account that asked for
 * it, so the next athlete's first sync is not followed by a pull they never
 * made.
 */
describe('a held refresh whose account ends', () => {
  function cancelSyncRefresh(): void {
    (
      require('@/shared/native/syncRefresh') as typeof import('@/shared/native/syncRefresh')
    ).cancelSyncRefresh();
  }

  it('is dropped, so the next settle syncs nothing extra', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Busy]);

    requestSyncRefresh();
    cancelSyncRefresh();
    engine.settle();

    expect(engine.pullAll).toHaveBeenCalledTimes(1);
  });

  vaultIt('lets go of the listener rather than leaving it on the old engine', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Busy]);

    requestSyncRefresh();
    cancelSyncRefresh();

    expect(engine.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('holds the next pull again, because the wait is dropped and not disabled', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Busy, FfiStartOutcome.Busy]);

    requestSyncRefresh();
    cancelSyncRefresh();
    requestSyncRefresh();
    engine.settle();

    expect(engine.pullAll).toHaveBeenCalledTimes(3);
  });

  vaultIt('is a no-op when nothing is held', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Started]);

    cancelSyncRefresh();

    expect(engine.unsubscribe).not.toHaveBeenCalled();
  });
});

/**
 * Scenario: the library's sources are Garmin, imported files or a phone store,
 * none of which holds an intervals.icu credential.
 *
 * Expected behaviour: the refresh asks the engine once, which chooses the
 * sources, and asks for no sign-in unless a connected source refused for one.
 */
describe('a refresh leaves the choice of sources to the engine', () => {
  it('asks one pull of a Garmin library and no sign-in', () => {
    const engine = engineThatRefuses([]);

    expect(requestSyncRefresh()).toBe(false);

    expect(engine.pullAll.mock.calls).toEqual([[FfiPullTrigger.Refresh]]);
  });

  it('reads an owed Health Connect once for a launch followed at once by a refresh', async () => {
    const engine = engineThatRefuses([], [FfiSourceKind.HealthConnect]);
    const { Platform } = require('react-native') as typeof import('react-native');
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' });
    const { pullSources } =
      require('@/shared/native/pullSources') as typeof import('@/shared/native/pullSources');

    pullSources(FfiPullTrigger.Launch);
    requestSyncRefresh();
    await new Promise((resolve) => setImmediate(resolve));

    expect(engine.pullAll).toHaveBeenCalledTimes(2);
    expect(mockReadHealthConnect).toHaveBeenCalledTimes(1);
  });
});
