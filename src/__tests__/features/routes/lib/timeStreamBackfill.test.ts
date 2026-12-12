/**
 * Scenario: the upgrade path left activities without a `time` stream, so the
 * route sync asks Rust to fetch them and reports the drain to the banner.
 *
 * Expected behaviour: the count comes from what Rust announces, not from
 * re-reading the gap, and the wait ends when the caller goes away.
 */

import type { TFunction } from 'i18next';
import { backfillTimeStreams, timeStreamsProgress } from '@/features/routes/lib/timeStreamBackfill';
import { engine, FfiStartOutcome, sync } from 'veloqrs';

type MockListener = (payload?: unknown) => void;

const mockListeners = new Map<string, Set<MockListener>>();

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    sync: { syncTimeStreams: jest.fn(() => ({ outcome: 1 })) },
    engine: {
      getActivitiesNeedingTimeStreams: jest.fn(() => [] as string[]),
      subscribe: jest.fn((event: string, callback: MockListener) => {
        const forEvent = mockListeners.get(event) ?? new Set<MockListener>();
        forEvent.add(callback);
        mockListeners.set(event, forEvent);
        return () => forEvent.delete(callback);
      }),
    },
  })
);

const needing = engine.getActivitiesNeedingTimeStreams as unknown as jest.Mock;
const syncTimeStreams = sync.syncTimeStreams as unknown as jest.Mock;

/** Stands in for the announcement Rust makes off the JS thread. */
function announce(activityIds: string[]) {
  mockListeners.get('timeStreamsStored')?.forEach((listener) => listener({ activityIds }));
}

describe('backfillTimeStreams', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockListeners.clear();
    needing.mockReturnValue([]);
    syncTimeStreams.mockReturnValue({ outcome: FfiStartOutcome.Started });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('rejects with the engine failure rather than reporting nothing to fetch', async () => {
    const failure = Object.assign(new Error('Database'), { tag: 'Database' });
    needing.mockImplementation(() => {
      throw failure;
    });

    await expect(backfillTimeStreams(jest.fn())).rejects.toBe(failure);
    expect(syncTimeStreams).not.toHaveBeenCalled();
  });

  vaultIt('asks for nothing when every activity has its stream', async () => {
    await expect(backfillTimeStreams(jest.fn())).resolves.toEqual({ total: 0, remaining: 0 });

    expect(syncTimeStreams).not.toHaveBeenCalled();
  });

  vaultIt('waits on the announcement rather than re-reading the gap', async () => {
    needing.mockReturnValue(['a1', 'a2']);

    const backfill = backfillTimeStreams(jest.fn());
    await Promise.resolve();
    expect(syncTimeStreams).toHaveBeenCalledWith(['a1', 'a2']);
    const readsAtRequest = needing.mock.calls.length;

    announce(['a1', 'a2']);

    await expect(backfill).resolves.toEqual({ total: 2, remaining: 0 });
    expect(needing).toHaveBeenCalledTimes(readsAtRequest);
  });

  it('reports the drain as each batch lands', async () => {
    needing.mockReturnValue(['a1', 'a2', 'a3']);
    const onProgress = jest.fn();

    const backfill = backfillTimeStreams(onProgress);
    await Promise.resolve();
    announce(['a1']);
    announce(['a2', 'a3']);
    await backfill;

    expect(onProgress.mock.calls).toEqual([
      [0, 3],
      [1, 3],
      [3, 3],
    ]);
  });

  it('moves on with what never landed', async () => {
    needing.mockReturnValue(['a1', 'a2']);

    const backfill = backfillTimeStreams(jest.fn());
    await Promise.resolve();
    announce(['a1']);
    jest.advanceTimersByTime(60_000);

    await expect(backfill).resolves.toEqual({ total: 2, remaining: 1 });
  });

  it.each([
    ['backing off', FfiStartOutcome.NotReady],
    ['offline', FfiStartOutcome.Offline],
    ['not configured', FfiStartOutcome.NotConfigured],
    ['owing nothing', FfiStartOutcome.NotOwed],
  ])('moves on at once when the start is refused for %s', async (_reason, outcome) => {
    needing.mockReturnValue(['local-recording']);
    syncTimeStreams.mockReturnValue({ outcome });
    const onProgress = jest.fn();

    await expect(backfillTimeStreams(onProgress)).resolves.toEqual({ total: 1, remaining: 1 });
    expect(onProgress).not.toHaveBeenCalled();
    expect(mockListeners.get('timeStreamsStored')?.size ?? 0).toBe(0);
  });

  it('still waits when the same batch is already in flight', async () => {
    needing.mockReturnValue(['a1']);
    syncTimeStreams.mockReturnValue({ outcome: FfiStartOutcome.Busy });

    const backfill = backfillTimeStreams(jest.fn());
    await Promise.resolve();
    announce(['a1']);

    await expect(backfill).resolves.toEqual({ total: 1, remaining: 0 });
  });

  vaultIt('ends the wait when the screen goes away', async () => {
    needing.mockReturnValue(['a1']);
    const controller = new AbortController();

    const backfill = backfillTimeStreams(jest.fn(), controller.signal);
    await Promise.resolve();
    controller.abort();

    await expect(backfill).resolves.toEqual({ total: 1, remaining: 1 });
    expect(mockListeners.get('timeStreamsStored')?.size ?? 0).toBe(0);
  });
});

describe('timeStreamsProgress', () => {
  vaultIt('names the time-stream stage with the counts', () => {
    const t = jest.fn((key: string) => key) as unknown as TFunction;
    const row = timeStreamsProgress(3, 7, t);
    expect(row).toMatchObject({ status: 'fetching', completed: 3, total: 7, percent: 50 });
    expect(row.message).toBe('cache.fetchingTimeStreams');
    expect(t).toHaveBeenCalledWith('cache.fetchingTimeStreams', {
      completed: 3,
      total: 7,
    });
  });
});
