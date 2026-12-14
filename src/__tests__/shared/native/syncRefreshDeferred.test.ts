/**
 * Scenario: the athlete pulls to refresh while a sync already holds the
 * exclusive slot. `syncNow()` refuses, every caller discards the answer, and
 * the gesture resolves over unchanged data.
 *
 * Expected behaviour: a refused refresh is not dropped. It runs when the slot
 * frees, so the pull the athlete made reaches intervals.icu rather than
 * redrawing what the last sync wrote.
 */

import { FfiSourceKind, FfiStartOutcome } from 'veloqrs';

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
const mockPullGarminNow = jest.fn();
jest.mock('@/shared/native/garminPull', () => ({ pullGarminNow: () => mockPullGarminNow() }));

/**
 * The deferral is module state, and a module holds it for the life of the
 * process. Each case gets its own copy so one pull left pending does not
 * arrive in the next.
 */
function requestSyncRefresh(): FfiStartOutcome {
  return (
    require('@/shared/native/syncRefresh') as typeof import('@/shared/native/syncRefresh')
  ).requestSyncRefresh();
}

/** An intervals.icu library, the source a refresh has always synced. */
const INTERVALS_LIBRARY = [{ kind: FfiSourceKind.Intervals, enabled: true }];

function engineThatRefuses(
  answers: (FfiStartOutcome | { outcome: FfiStartOutcome; retryAtMs?: number })[],
  sources: { kind: FfiSourceKind; enabled: boolean }[] = INTERVALS_LIBRARY
) {
  const listeners: Record<string, (() => void)[]> = {};
  const syncNow = jest.fn(() => answers.shift() ?? FfiStartOutcome.Started);
  // The real unsubscribe drops the listener, and a fake that only counts calls
  // leaves a retired one to fire again on the next settle.
  const unsubscribe = jest.fn();
  const engine = {
    syncNow,
    getLibrarySources: jest.fn(() => sources),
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
    syncNow,
    subscribe: engine.subscribe,
    unsubscribe,
    settle: () => [...(listeners.syncSettled ?? [])].forEach((listener) => listener()),
    listeners,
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

    expect(requestSyncRefresh()).toBe(FfiStartOutcome.Held);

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

    expect(requestSyncRefresh()).toBe(FfiStartOutcome.Busy);
    expect(engine.syncNow).toHaveBeenCalledTimes(1);

    engine.settle();

    expect(engine.syncNow).toHaveBeenCalledTimes(2);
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

    expect(engine.syncNow).toHaveBeenCalledTimes(4);
  });

  vaultIt('tries again on the next settle when the slot was taken first', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Busy, FfiStartOutcome.Busy]);

    requestSyncRefresh();
    engine.settle();
    expect(engine.syncNow).toHaveBeenCalledTimes(2);

    engine.settle();

    expect(engine.syncNow).toHaveBeenCalledTimes(3);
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

    expect(engine.syncNow.mock.calls).toEqual([[true], [true]]);
  });
});

describe('a refresh that is accepted', () => {
  vaultIt('defers nothing', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Started]);

    expect(requestSyncRefresh()).toBe(FfiStartOutcome.Started);
    expect(engine.subscribe).not.toHaveBeenCalled();
  });
});

describe('no engine', () => {
  vaultIt('is not a refusal to defer, because there is nothing to defer to', () => {
    mockGetEngine.mockReturnValue(null);

    expect(requestSyncRefresh()).toBe(FfiStartOutcome.NotReady);
  });
});

describe('a refusal no wait can lift', () => {
  it('is not held, because no settle will make a missing credential appear', () => {
    const engine = engineThatRefuses([FfiStartOutcome.NotConfigured]);

    expect(requestSyncRefresh()).toBe(FfiStartOutcome.NotConfigured);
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

    expect(engine.syncNow).toHaveBeenCalledTimes(1);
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

    expect(engine.syncNow).toHaveBeenCalledTimes(3);
  });

  vaultIt('is a no-op when nothing is held', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Started]);

    cancelSyncRefresh();

    expect(engine.unsubscribe).not.toHaveBeenCalled();
  });
});

/**
 * Scenario: the athlete pulls to refresh in a library whose only source is a
 * Garmin account, or imported files, which hold no intervals.icu credential.
 *
 * Expected behaviour: the refresh pulls the sources the library holds. A
 * files library has nothing to pull and says nothing; a Garmin library starts
 * its Garmin pass rather than an intervals.icu sync that would refuse with
 * "Sign in to sync."
 */
describe('which pull a refresh starts, by the sources the library holds', () => {
  it('starts nothing for a files library, and the answer carries no notice', () => {
    const engine = engineThatRefuses([], []);

    expect(requestSyncRefresh()).toBe(FfiStartOutcome.NotOwed);

    expect(engine.syncNow).not.toHaveBeenCalled();
    expect(mockPullGarminNow).not.toHaveBeenCalled();
  });

  it('starts the Garmin pass for a Garmin library and does not sync intervals.icu', () => {
    const engine = engineThatRefuses([], [{ kind: FfiSourceKind.Garmin, enabled: true }]);
    mockPullGarminNow.mockReturnValue(true);

    expect(requestSyncRefresh()).toBe(FfiStartOutcome.Started);

    expect(mockPullGarminNow).toHaveBeenCalledTimes(1);
    expect(engine.syncNow).not.toHaveBeenCalled();
  });

  it('keeps the intervals.icu sync for an intervals.icu library', () => {
    const engine = engineThatRefuses([FfiStartOutcome.Started]);

    expect(requestSyncRefresh()).toBe(FfiStartOutcome.Started);

    expect(engine.syncNow).toHaveBeenCalledWith(true);
    expect(mockPullGarminNow).not.toHaveBeenCalled();
  });

  it('leaves Garmin to the intervals.icu sync when a library holds both', () => {
    const engine = engineThatRefuses(
      [FfiStartOutcome.Started],
      [
        { kind: FfiSourceKind.Intervals, enabled: true },
        { kind: FfiSourceKind.Garmin, enabled: true },
      ]
    );

    requestSyncRefresh();

    expect(engine.syncNow).toHaveBeenCalledTimes(1);
    expect(mockPullGarminNow).not.toHaveBeenCalled();
  });
});
