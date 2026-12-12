/**
 * Scenario: a push wakes the background task, which needs the activity's name
 * and type before it can write a notification. The body is fetched by Rust on
 * a thread of its own.
 *
 * Expected behaviour: the task asks once and then waits for the engine to say
 * the body landed. Between the request and that announcement it makes no
 * engine call at all, which matters because the read it used to run on a timer
 * scans and parses every body in a thirty-day window.
 *
 * The read itself is now a primary-key lookup: the engine is asked for the one
 * activity rather than for a window the task then parses to find it. The push
 * task is the least affordable place to do a page of JSON work.
 */

import { FfiStartOutcome, type ActivityRecord } from 'veloqrs';
import { awaitActivityBody, readStoredActivity } from '@/features/insights/lib/awaitActivityBody';

// Hoisted above the imports by babel-jest whatever it is written after, so it
// sits here rather than ahead of them, where `import/first` reads it as an
// import out of order.
// The sync and activities namespaces answer through the engine the last `fakeEngine` call made.
const mockCurrent: {
  engine?: {
    syncActivityDetail: (id: string) => unknown;
    getActivityRecord: (id: string) => unknown;
  };
} = {};
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    sync: { syncActivityDetail: (id: string) => mockCurrent.engine?.syncActivityDetail(id) },
    activities: { getActivityRecord: (id: string) => mockCurrent.engine?.getActivityRecord(id) },
  })
);

type Listener = (payload?: { kind?: string; activityId?: string }) => void;

type Stored = { id: string; name?: string };

function fakeEngine(stored: Record<string, Stored> = {}, outcome = FfiStartOutcome.Started) {
  const listeners = new Map<string, Set<Listener>>();
  const reads: number[] = [];
  const windowReads: number[] = [];
  const engine = {
    bodies: { ...stored } as Record<string, Stored>,
    detailRequests: [] as string[],
    getFeedCards(oldest: number, newest: number) {
      windowReads.push(newest - oldest);
      return Object.values(engine.bodies);
    },
    getActivityRecord(activityId: string) {
      reads.push(1);
      return (engine.bodies[activityId] ?? null) as ActivityRecord | null;
    },
    syncActivityDetail(activityId: string) {
      engine.detailRequests.push(activityId);
      return outcome;
    },
    subscribe(event: string, callback: Listener) {
      const set = listeners.get(event) ?? new Set<Listener>();
      listeners.set(event, set);
      set.add(callback);
      return () => set.delete(callback);
    },
    /** Stand in for Rust: store the body, then announce it. */
    land(activityId: string, body: Omit<Stored, 'id'>) {
      engine.bodies[activityId] = { id: activityId, ...body };
      listeners.get('bodyStored')?.forEach((cb) => cb({ kind: 'activity_detail', activityId }));
    },
    announceOnly(activityId: string) {
      listeners.get('bodyStored')?.forEach((cb) => cb({ kind: 'activity_detail', activityId }));
    },
    listenerCount(event: string) {
      return listeners.get(event)?.size ?? 0;
    },
    reads: () => reads.length,
    windowReads: () => windowReads.length,
  };
  mockCurrent.engine = engine;
  return engine;
}

describe('awaiting an activity body', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('returns a body that is already stored without asking for it', async () => {
    const engine = fakeEngine({ a1: { id: 'a1', name: 'Morning ride' } });

    const body = await awaitActivityBody(engine, 'a1');

    expect(body?.name).toBe('Morning ride');
    expect(engine.detailRequests).toEqual([]);
  });

  it('asks once and reads nothing until the engine announces the landing', async () => {
    const engine = fakeEngine();
    const pending = awaitActivityBody(engine, 'a1');

    expect(engine.detailRequests).toEqual(['a1']);
    const readsAfterRequest = engine.reads();

    jest.advanceTimersByTime(5_000);
    expect(engine.reads()).toBe(readsAfterRequest);

    engine.land('a1', { name: 'Evening swim' });
    expect(await pending).toMatchObject({ name: 'Evening swim' });
  });

  it('ignores a body that landed for another activity', async () => {
    const engine = fakeEngine();
    const pending = awaitActivityBody(engine, 'a1');

    engine.land('a2', { name: 'Someone else' });
    jest.advanceTimersByTime(1_000);
    engine.land('a1', { name: 'Ours' });

    expect(await pending).toMatchObject({ name: 'Ours' });
  });

  it('gives up at the deadline rather than waiting for a body that never comes', async () => {
    const engine = fakeEngine();
    const pending = awaitActivityBody(engine, 'a1', 15_000);

    jest.advanceTimersByTime(15_000);

    expect(await pending).toBeNull();
    expect(engine.listenerCount('bodyStored')).toBe(0);
  });

  it('unsubscribes once the body has landed', async () => {
    const engine = fakeEngine();
    const pending = awaitActivityBody(engine, 'a1');
    engine.land('a1', { name: 'Ride' });
    await pending;

    expect(engine.listenerCount('bodyStored')).toBe(0);
  });

  it('waits on for an announcement whose body it cannot find', async () => {
    const engine = fakeEngine();
    const pending = awaitActivityBody(engine, 'a1', 15_000);

    engine.announceOnly('a1');
    jest.advanceTimersByTime(15_000);

    expect(await pending).toBeNull();
  });

  it('asks the engine for the one activity, never for a window of them', async () => {
    const engine = fakeEngine({ 'i-1': { id: 'i-1', name: 'Ride' } });

    await expect(awaitActivityBody(engine, 'i-1')).resolves.toEqual({ id: 'i-1', name: 'Ride' });

    expect(engine.reads()).toBe(1);
    expect(engine.windowReads()).toBe(0);
  });

  vaultIt('still reads one activity when the body lands after the request', async () => {
    const engine = fakeEngine();
    const pending = awaitActivityBody(engine, 'i-2');
    engine.land('i-2', { name: 'Later' });

    await expect(pending).resolves.toEqual({ id: 'i-2', name: 'Later' });

    expect(engine.windowReads()).toBe(0);
  });

  it('settles at once on a refusal no waiting can change', async () => {
    const engine = fakeEngine({}, FfiStartOutcome.NotConfigured);

    const body = await awaitActivityBody(engine, 'a1', 15_000);

    expect(body).toBeNull();
    expect(engine.listenerCount('bodyStored')).toBe(0);
  });

  it('waits out a refusal that asking again could change', async () => {
    const engine = fakeEngine({}, FfiStartOutcome.Busy);
    const pending = awaitActivityBody(engine, 'a1', 15_000);

    expect(engine.listenerCount('bodyStored')).toBe(1);
    engine.land('a1', { name: 'Landed anyway' });

    expect(await pending).toMatchObject({ name: 'Landed anyway' });
  });

  vaultIt('reads null for an activity the engine has not got, without scanning', () => {
    const engine = fakeEngine({ 'i-9': { id: 'i-9' } });

    expect(readStoredActivity('i-1')).toBeNull();
    expect(engine.windowReads()).toBe(0);
  });
});
