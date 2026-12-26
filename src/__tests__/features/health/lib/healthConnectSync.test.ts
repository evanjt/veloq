/**
 * Scenario: the app reads exercise sessions from the phone's health store and
 * hands each to the engine.
 *
 * Expected behaviour: a first read hands every session once; a later read with
 * a stored token hands only the changes; a deletion reaches the engine by id;
 * an expired token re-reads from the last stored session start; a session
 * whose route was not granted still stores, without positions; each series
 * reaches the engine apart from the others, in milliseconds, with no samples
 * joined here; a sync state saved before the series went apart reads as a
 * first read once; a series type granted after sessions were stored, or one
 * no saved state records, reads every session again once, after the changes;
 * the history grant added later reads every session again once, with no bound.
 *
 * Over two nights of sleep sessions, resting heart rate, RMSSD and body
 * weight, each local day is handed over once, HRV carries the method `rmssd`,
 * a night is merged into the day it ends with awake time left out, only granted
 * record types are read, and the cursor moves after the engine took the days.
 */
import { FfiSourceKind } from 'veloqrs';
import {
  HEALTH_CONNECT_SOURCE,
  syncHealthConnect,
  syncHealthConnectWellness,
  SessionGoneError,
  type HealthPlatform,
  type HealthSyncState,
  type PlatformSession,
  type SessionPage,
  type SessionQuery,
} from '@/features/health/lib/healthConnectSync';
import { healthConnectSyncSettings } from '@/features/health/lib/healthConnectSyncState';
import type { HealthConnectApi } from '@/features/health/lib/healthConnectPlatform';
import type {
  PlatformWellnessRead,
  PlatformWellnessStored,
} from '@/features/health/lib/platformWellness';

const mockSettings = new Map<string, string>();
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn(async (key: string) => mockSettings.get(key) ?? null),
  setSetting: jest.fn(async (key: string, value: string) => {
    mockSettings.set(key, value);
  }),
  removeSetting: jest.fn(async (key: string) => {
    mockSettings.delete(key);
  }),
}));

type Stored = {
  recordId: string;
  route: Record<string, unknown>[];
  heartRate: Record<string, unknown>[];
  [key: string]: unknown;
};

function session(
  id: string,
  startUnix: number,
  extra: Partial<PlatformSession> = {}
): PlatformSession {
  const startMs = startUnix * 1000;
  return {
    id,
    kind: 'BIKING',
    startUnix,
    endUnix: startUnix + 60,
    utcOffsetSecs: 3600,
    route: [{ timeMs: startMs, lat: 46.5, lon: 7.25, altitude: 500 }],
    heartRate: [{ startMs, value: 120 }],
    power: [],
    speed: [],
    cadence: [],
    distance: [],
    laps: [],
    ...extra,
  };
}

function fixture(overrides: Partial<HealthPlatform> = {}) {
  const stored: { source: FfiSourceKind; json: Stored }[] = [];
  const removed: { source: FfiSourceKind; id: string }[] = [];
  const engine = {
    storeHealthSessions: jest.fn(async (source: FfiSourceKind, jsons: string[]) => {
      const outcomes: unknown[] = [];
      for (const json of jsons) outcomes.push(await engine.storeHealthSession(source, json));
      return outcomes;
    }),
    storeHealthSession: jest.fn(async (source: FfiSourceKind, json: string) => {
      stored.push({ source, json: JSON.parse(json) as Stored });
    }),
    removeHealthSession: jest.fn(async (source: FfiSourceKind, id: string) => {
      removed.push({ source, id });
    }),
    recentHealthSessions: jest.fn(async (_source: FfiSourceKind, _now: number) => [] as string[]),
    settleUnseenHealthSessions: jest.fn(
      async (_source: FfiSourceKind, _seen: string[], _from: number, _to: number) => 0
    ),
  };
  let memory: HealthSyncState = { token: null, lastSessionStart: null };
  const state = {
    load: jest.fn(async () => memory),
    save: jest.fn(async (next: HealthSyncState) => {
      memory = next;
    }),
  };
  const platform: HealthPlatform = {
    routeGranted: async () => true,
    seriesGranted: async () => [],
    historyGranted: async () => false,
    requestRoute: jest.fn(async () => null),
    readSession: jest.fn(async (id: string) => session(id, 1000)),
    changesToken: jest.fn(async () => 'token-1'),
    readSessions: jest.fn(async () => ({ sessions: [], nextPageToken: undefined })),
    readChanges: jest.fn(async () => ({
      upserted: [],
      deletedIds: [],
      nextToken: 'token-2',
      expired: false,
    })),
    ...overrides,
  };
  return { stored, removed, engine, state, platform, memory: () => memory };
}

describe('syncHealthConnect', () => {
  it('hands every session once on the first read, paged, and keeps a token', async () => {
    const pages = [
      { sessions: [session('a', 1000), session('b', 2000)], nextPageToken: 'p2' },
      { sessions: [session('c', 3000)], nextPageToken: undefined },
    ];
    const f = fixture({
      readSessions: jest.fn(async () => pages.shift()!),
    });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.stored.map((s) => s.json.recordId)).toEqual(['a', 'b', 'c']);
    expect(f.stored.every((s) => s.source === HEALTH_CONNECT_SOURCE)).toBe(true);
    expect(f.memory()).toEqual({ token: 'token-1', lastSessionStart: 3000 });
  });

  it('stores a page of sessions with no changed key on any, and moves the token', async () => {
    const f = fixture({
      readSessions: jest.fn(async () => ({
        sessions: [session('a', 1000), session('b', 2000), session('c', 3000)],
        nextPageToken: undefined,
      })),
    });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.engine.storeHealthSessions).toHaveBeenCalledTimes(1);
    expect(f.stored.map((s) => s.json.recordId)).toEqual(['a', 'b', 'c']);
    expect(f.stored.some((s) => 'changed' in s.json)).toBe(false);
    expect(f.memory()).toEqual({ token: 'token-1', lastSessionStart: 3000 });
  });

  it('hands each series apart, in milliseconds, with no samples joined by the app', async () => {
    const f = fixture({
      readSessions: jest.fn(async () => ({
        sessions: [
          session('a', 1000, {
            route: [
              {
                timeMs: 1000500,
                lat: 46.5,
                lon: 7.25,
                horizontalAccuracy: 3.5,
                verticalAccuracy: 0.25,
              },
            ],
            heartRate: [
              { startMs: 1000100, value: 120 },
              { startMs: 1000700, value: 130 },
            ],
            distance: [
              { startMs: 1000000, endMs: 1000300, metres: 500 },
              { startMs: 1000300, endMs: 1000600, metres: 480 },
            ],
          }),
        ],
        nextPageToken: undefined,
      })),
    });
    await syncHealthConnect(f.platform, f.engine, f.state);
    const [stored] = f.stored;
    expect(stored.json.samples).toBeUndefined();
    expect(stored.json.route).toEqual([
      { timeMs: 1000500, lat: 46.5, lon: 7.25, horizontalAccuracy: 3.5, verticalAccuracy: 0.25 },
    ]);
    expect(stored.json.heartRate).toEqual([
      { startMs: 1000100, value: 120 },
      { startMs: 1000700, value: 130 },
    ]);
    expect(stored.json.distance).toEqual([
      { startMs: 1000000, endMs: 1000300, metres: 500 },
      { startMs: 1000300, endMs: 1000600, metres: 480 },
    ]);
  });

  it('hands only the changes when a token is stored', async () => {
    const f = fixture({
      readChanges: jest.fn(async () => ({
        upserted: [session('d', 4000)],
        deletedIds: [],
        nextToken: 'token-3',
        expired: false,
      })),
    });
    await f.state.save({ token: 'token-2', lastSessionStart: 3000 });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.platform.readSessions).not.toHaveBeenCalled();
    expect(f.stored.map((s) => s.json.recordId)).toEqual(['d']);
    expect(f.memory()).toEqual({ token: 'token-3', lastSessionStart: 4000 });
  });

  it('sends a reported change with the ids deleted in the same report, and a repeat read without', async () => {
    const f = fixture({
      readChanges: jest.fn(async () => ({
        upserted: [session('d', 4000)],
        deletedIds: ['old'],
        nextToken: 'token-3',
        expired: false,
      })),
    });
    await f.state.save({ token: 'token-2', lastSessionStart: 3000 });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.stored.map((s) => s.json)).toEqual([
      expect.objectContaining({ recordId: 'd', changed: ['old'] }),
    ]);

    const g = fixture({
      readChanges: jest.fn(async () => ({
        upserted: [session('e', 4000)],
        deletedIds: [],
        nextToken: 'token-3',
        expired: false,
      })),
    });
    await g.state.save({ token: 'token-2', lastSessionStart: 3000 });
    await syncHealthConnect(g.platform, g.engine, g.state);
    expect(g.stored[0]?.json).toHaveProperty('changed', []);

    const h = fixture({
      readSessions: jest.fn(async () => ({ sessions: [session('a', 1000)] })),
    });
    await syncHealthConnect(h.platform, h.engine, h.state);
    expect(h.stored[0]?.json).not.toHaveProperty('changed');
  });

  it('reaches the engine with a deletion by id', async () => {
    const f = fixture({
      readChanges: jest.fn(async () => ({
        upserted: [],
        deletedIds: ['a'],
        nextToken: 'token-3',
        expired: false,
      })),
    });
    await f.state.save({ token: 'token-2', lastSessionStart: 3000 });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.removed).toEqual([{ source: HEALTH_CONNECT_SOURCE, id: 'a' }]);
    expect(f.memory().token).toBe('token-3');
  });

  it('steps past a deletion the engine refuses and still saves the token', async () => {
    const f = fixture({
      readChanges: jest.fn(async () => ({
        upserted: [],
        deletedIds: ['stuck', 'after'],
        nextToken: 'token-3',
        expired: false,
      })),
    });
    f.engine.removeHealthSession.mockRejectedValueOnce(new Error('storage failure'));
    await f.state.save({ token: 'token-2', lastSessionStart: 3000 });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.removed).toEqual([{ source: HEALTH_CONNECT_SOURCE, id: 'after' }]);
    expect(f.memory().token).toBe('token-3');
  });

  it('re-reads from well before the last stored session start when the token expired', async () => {
    const readSessions = jest.fn(async () => ({
      sessions: [session('c', 3000)],
      nextPageToken: undefined,
    }));
    const f = fixture({
      readSessions,
      readChanges: jest.fn(async () => ({
        upserted: [],
        deletedIds: [],
        nextToken: '',
        expired: true,
      })),
    });
    await f.state.save({ token: 'old', lastSessionStart: 100 * 86400 });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(readSessions).toHaveBeenCalledWith(
      expect.objectContaining({ fromUnix: 10 * 86400, includeRoute: true })
    );
    expect(f.stored.map((s) => s.json.recordId)).toEqual(['c']);
    expect(f.memory().token).toBe('token-1');
  });

  it('settles held sessions an expired-token read did not see and reads a late, earlier one', async () => {
    const lastStart = 100 * 86400;
    const late = session('late', lastStart - 20 * 86400);
    const readSessions = jest.fn(async () => ({
      sessions: [late, session('kept', lastStart)],
      nextPageToken: undefined,
    }));
    const f = fixture({
      historyGranted: async () => true,
      readSessions,
      readChanges: jest.fn(async () => ({
        upserted: [],
        deletedIds: [],
        nextToken: '',
        expired: true,
      })),
    });
    await f.state.save({
      token: 'old',
      lastSessionStart: lastStart,
      seriesGranted: ['ReadHealthDataHistory'],
    });
    await syncHealthConnect(f.platform, f.engine, f.state);

    const query = (readSessions.mock.calls[0] as unknown as [SessionQuery])[0];
    expect(query.fromUnix).toBeLessThan(late.startUnix);
    expect(f.stored.map((s) => s.json.recordId)).toEqual(['late', 'kept']);
    const [source, seen, from] = f.engine.settleUnseenHealthSessions.mock.calls[0];
    expect(source).toBe(HEALTH_CONNECT_SOURCE);
    expect(seen).toEqual(['late', 'kept']);
    expect(from).toBe(query.fromUnix);
  });

  it('settles nothing on a first read with no token, even with the history grant and an empty page', async () => {
    const f = fixture({
      historyGranted: async () => true,
      readSessions: jest.fn(async () => ({ sessions: [], nextPageToken: undefined })),
    });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.engine.settleUnseenHealthSessions).not.toHaveBeenCalled();
  });

  it('settles nothing on a first read with no token that delivered sessions', async () => {
    const f = fixture({
      historyGranted: async () => true,
      readSessions: jest.fn(async () => ({
        sessions: [session('a', 5000)],
        nextPageToken: undefined,
      })),
    });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.engine.settleUnseenHealthSessions).not.toHaveBeenCalled();
  });

  it('settles nothing when an expired-token read delivered nothing', async () => {
    const f = fixture({
      historyGranted: async () => true,
      readSessions: jest.fn(async () => ({ sessions: [], nextPageToken: undefined })),
      readChanges: jest.fn(async () => ({
        upserted: [],
        deletedIds: [],
        nextToken: '',
        expired: true,
      })),
    });
    await f.state.save({ token: 'old', lastSessionStart: 5000 });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.engine.settleUnseenHealthSessions).not.toHaveBeenCalled();
  });

  it('settles nothing below the first session a read without the history grant delivered', async () => {
    const f = fixture({
      readChanges: jest.fn(async () => ({
        upserted: [],
        deletedIds: [],
        nextToken: '',
        expired: true,
      })),
      readSessions: jest.fn(async () => ({
        sessions: [session('a', 5000), session('b', 9000)],
        nextPageToken: undefined,
      })),
    });
    await f.state.save({ token: 'old', lastSessionStart: 9000 });
    await syncHealthConnect(f.platform, f.engine, f.state);
    const [, , from] = f.engine.settleUnseenHealthSessions.mock.calls[0];
    expect(from).toBe(5000);
  });

  it('settles nothing from a read that resumed part way through the history', async () => {
    const f = fixture({
      historyGranted: async () => true,
      readSessions: jest.fn(async () => ({
        sessions: [session('c', 3000)],
        nextPageToken: undefined,
      })),
    });
    await f.state.save({
      token: 'old',
      lastSessionStart: 3000,
      resume: { token: 'token-0', fromUnix: null, pageToken: 'p2' },
    });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.engine.settleUnseenHealthSessions).not.toHaveBeenCalled();
  });

  it('stores a session without a route when the route permission is denied', async () => {
    const readSessions = jest.fn(async () => ({
      sessions: [session('a', 1000, { route: [] })],
      nextPageToken: undefined,
    }));
    const f = fixture({ routeGranted: async () => false, readSessions });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(readSessions).toHaveBeenCalledWith(expect.objectContaining({ includeRoute: false }));
    expect(f.stored).toHaveLength(1);
    expect(f.stored[0].json.route).toEqual([]);
    expect(f.stored[0].json.heartRate).toEqual([{ startMs: 1000000, value: 120 }]);
  });

  const withheld = (id: string, startUnix: number) =>
    session(id, startUnix, { route: [], routeWithheld: true });
  const granted = [{ timeMs: 9000, lat: 46.7, lon: 7.4 }];
  const onePage = (...sessions: PlatformSession[]) =>
    jest.fn(async () => ({ sessions, nextPageToken: undefined }));

  it('does not keep the route of a session the engine refuses waiting for a later read', async () => {
    const f = fixture({
      readSessions: onePage(withheld('a', 1000)),
      readSession: jest.fn(async () => withheld('a', 1000)),
    });
    f.engine.storeHealthSession.mockResolvedValueOnce({
      tag: 'Refused',
      reason: 'the session did not parse',
    } as never);
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.platform.readSession).not.toHaveBeenCalled();
    expect(f.memory().pendingRoutes).toBeUndefined();
    expect(f.memory().token).toBe('token-1');
  });

  it('asks for a withheld route, newest ride first, and hands the granted route on', async () => {
    const requestRoute = jest.fn(async () => granted);
    const f = fixture({
      readSessions: onePage(withheld('a', 1000), withheld('b', 2000)),
      readSession: jest.fn(async (id: string) => withheld(id, id === 'a' ? 1000 : 2000)),
      requestRoute,
    });
    await syncHealthConnect(f.platform, f.engine, f.state, { askForRoutes: true });
    expect(requestRoute.mock.calls).toEqual([['b'], ['a']]);
    expect(f.stored.map((s) => [s.json.recordId, s.json.route.length])).toEqual([
      ['a', 0],
      ['b', 0],
      ['b', 1],
      ['a', 1],
    ]);
    expect(f.stored.every((s) => !('routeWithheld' in s.json))).toBe(true);
    expect(f.memory().pendingRoutes).toBeUndefined();
  });

  it('stops asking at the first refusal and remembers the rides', async () => {
    const requestRoute = jest.fn(async () => null);
    const f = fixture({
      readSessions: onePage(withheld('a', 1000), withheld('b', 2000)),
      readSession: jest.fn(async (id: string) => withheld(id, 1000)),
      requestRoute,
    });
    await syncHealthConnect(f.platform, f.engine, f.state, { askForRoutes: true });
    expect(requestRoute).toHaveBeenCalledTimes(1);
    expect(f.stored).toHaveLength(2);
    expect(f.memory().pendingRoutes).toEqual(['a', 'b']);
    expect(f.memory().token).toBe('token-1');
  });

  it('shows no dialog on a read the athlete did not start', async () => {
    const readSession = jest.fn(async (id: string) => withheld(id, 1000));
    const f = fixture({ readSessions: onePage(withheld('a', 1000)), readSession });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.platform.requestRoute).not.toHaveBeenCalled();
    expect(f.memory().pendingRoutes).toEqual(['a']);
  });

  it('gives a ride stored earlier its route once the platform hands it over', async () => {
    const f = fixture({
      readSession: jest.fn(async (id: string) => session(id, 1000, { route: granted })),
    });
    await f.state.save({ token: 'token-1', lastSessionStart: 1000, pendingRoutes: ['a'] });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.stored.map((s) => [s.json.recordId, s.json.route.length])).toEqual([['a', 1]]);
    expect(f.memory().pendingRoutes).toBeUndefined();
  });

  it('forgets a waiting ride the platform deletes', async () => {
    const f = fixture({
      readChanges: jest.fn(async () => ({
        upserted: [],
        deletedIds: ['a'],
        nextToken: 'token-2',
        expired: false,
      })),
    });
    await f.state.save({ token: 'token-1', lastSessionStart: 1000, pendingRoutes: ['a'] });
    await syncHealthConnect(f.platform, f.engine, f.state, { askForRoutes: true });
    expect(f.platform.readSession).not.toHaveBeenCalled();
    expect(f.memory().pendingRoutes).toBeUndefined();
  });

  it('does not wait on the route of a ride another source holds', async () => {
    const f = fixture({ readSessions: onePage(withheld('a', 1000)) });
    f.engine.storeHealthSession.mockResolvedValueOnce({ tag: 'Linked' } as never);
    await syncHealthConnect(f.platform, f.engine, f.state, { askForRoutes: true });
    expect(f.platform.requestRoute).not.toHaveBeenCalled();
    expect(f.memory().pendingRoutes).toBeUndefined();
  });

  it('stores a changes page of sessions as one page, each carrying the deleted ids', async () => {
    const f = fixture({
      readChanges: jest.fn(async () => ({
        upserted: [1, 2, 3, 4, 5].map((n) => session(`s${n}`, n * 1000)),
        deletedIds: ['gone'],
        nextToken: 'token-3',
        expired: false,
      })),
    });
    await f.state.save({ token: 'token-2', lastSessionStart: 0 });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.engine.storeHealthSessions).toHaveBeenCalledTimes(1);
    expect(f.stored.map((s) => s.json.recordId)).toEqual(['s1', 's2', 's3', 's4', 's5']);
    expect(f.stored.every((s) => (s.json.changed as string[]).includes('gone'))).toBe(true);
    expect(f.removed.map((r) => r.id)).toEqual(['gone']);
  });

  it('reads the recent sessions again as one page', async () => {
    const f = fixture();
    f.engine.recentHealthSessions.mockResolvedValueOnce(['r1', 'r2', 'r3']);
    await f.state.save({ token: 'token-1', lastSessionStart: 0 });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.engine.storeHealthSessions).toHaveBeenCalledTimes(1);
    expect(f.stored.map((s) => s.json.recordId)).toEqual(['r1', 'r2', 'r3']);
  });

  it('keeps the token where it was when a session fails to store', async () => {
    const f = fixture({
      readChanges: jest.fn(async () => ({
        upserted: [session('d', 4000)],
        deletedIds: [],
        nextToken: 'token-3',
        expired: false,
      })),
    });
    f.engine.storeHealthSession.mockRejectedValueOnce(new Error('disk full'));
    await f.state.save({ token: 'token-2', lastSessionStart: 3000 });
    await expect(syncHealthConnect(f.platform, f.engine, f.state)).rejects.toThrow('disk full');
    expect(f.memory().token).toBe('token-2');
  });

  it('stores the page reached after each page, before the next is asked for', async () => {
    const pages = new Map<string | undefined, SessionPage>([
      [undefined, { sessions: [session('a', 1000)], nextPageToken: 'p2' }],
      ['p2', { sessions: [session('b', 2000)], nextPageToken: 'p3' }],
      ['p3', { sessions: [session('c', 3000)], nextPageToken: undefined }],
    ]);
    const heldWhenAsked = new Map<string | undefined, HealthSyncState>();
    const f = fixture();
    f.platform.readSessions = jest.fn(async ({ pageToken }: SessionQuery) => {
      heldWhenAsked.set(pageToken, structuredClone(f.memory()));
      return pages.get(pageToken)!;
    });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(heldWhenAsked.get('p2')).toMatchObject({
      token: null,
      lastSessionStart: 1000,
      resume: { token: 'token-1', fromUnix: null, pageToken: 'p2' },
    });
    expect(heldWhenAsked.get('p3')?.resume?.pageToken).toBe('p3');
    expect(f.memory()).toEqual({ token: 'token-1', lastSessionStart: 3000 });
  });

  it('carries a read stopped on a page on from that page, with the token it began with', async () => {
    mockSettings.clear();
    const pages = new Map<string | undefined, SessionPage>([
      [undefined, { sessions: [session('a', 1000)], nextPageToken: 'p2' }],
      ['p2', { sessions: [session('b', 2000)], nextPageToken: undefined }],
    ]);
    let rateLimited = true;
    const readSessions = jest.fn(async ({ pageToken }: SessionQuery) => {
      if (pageToken === 'p2' && rateLimited) throw new Error('rate limit exceeded');
      return pages.get(pageToken)!;
    });
    const f = fixture({ readSessions });
    await expect(
      syncHealthConnect(f.platform, f.engine, healthConnectSyncSettings)
    ).rejects.toThrow('rate limit exceeded');
    expect(f.stored.map((s) => s.json.recordId)).toEqual(['a']);
    expect(JSON.parse(mockSettings.get('health_connect_sync_state')!)).toMatchObject({
      token: null,
      resume: { token: 'token-1', fromUnix: null, pageToken: 'p2' },
    });

    rateLimited = false;
    await syncHealthConnect(f.platform, f.engine, healthConnectSyncSettings);
    expect(readSessions).toHaveBeenLastCalledWith(expect.objectContaining({ pageToken: 'p2' }));
    expect(f.platform.changesToken).toHaveBeenCalledTimes(1);
    expect(f.stored.map((s) => s.json.recordId)).toEqual(['a', 'b']);
    expect(JSON.parse(mockSettings.get('health_connect_sync_state')!)).toEqual({
      token: 'token-1',
      lastSessionStart: 2000,
      layout: 3,
    });
  });

  it('does not mark a type granted part way through a read as covered', async () => {
    const pages = new Map<string | undefined, SessionPage>([
      [undefined, { sessions: [session('a', 1000)], nextPageToken: 'p2' }],
      ['p2', { sessions: [session('b', 2000)], nextPageToken: undefined }],
    ]);
    let failing = true;
    let granted: string[] = [];
    const readSessions = jest.fn(async ({ pageToken }: SessionQuery) => {
      if (pageToken === 'p2' && failing) throw new Error('rate limit exceeded');
      return pages.get(pageToken)!;
    });
    const f = fixture({ readSessions, seriesGranted: async () => granted });
    await expect(syncHealthConnect(f.platform, f.engine, f.state)).rejects.toThrow('rate limit');

    failing = false;
    granted = ['Power'];
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.memory().seriesGranted).toBeUndefined();

    readSessions.mockClear();
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(readSessions).toHaveBeenCalledWith(
      expect.objectContaining({ fromUnix: undefined, pageToken: undefined })
    );
  });

  it('settles the sessions of every page when an expired-token read is resumed', async () => {
    const lastStart = 100 * 86400;
    const pages = new Map<string | undefined, SessionPage>([
      [undefined, { sessions: [session('a', lastStart)], nextPageToken: 'p2' }],
      ['p2', { sessions: [session('b', lastStart - 1000)], nextPageToken: undefined }],
    ]);
    let failing = true;
    const readSessions = jest.fn(async ({ pageToken }: SessionQuery) => {
      if (pageToken === 'p2' && failing) throw new Error('rate limit exceeded');
      return pages.get(pageToken)!;
    });
    const f = fixture({
      historyGranted: async () => true,
      readSessions,
      readChanges: jest.fn(async () => ({
        upserted: [],
        deletedIds: [],
        nextToken: '',
        expired: true,
      })),
    });
    await f.state.save({
      token: 'old',
      lastSessionStart: lastStart,
      seriesGranted: ['ReadHealthDataHistory'],
    });
    await expect(syncHealthConnect(f.platform, f.engine, f.state)).rejects.toThrow('rate limit');
    failing = false;
    await syncHealthConnect(f.platform, f.engine, f.state);
    const [, seen] = f.engine.settleUnseenHealthSessions.mock.calls[0];
    expect([...seen].sort()).toEqual(['a', 'b']);
  });

  it('reads nothing and stores nothing for an empty first read', async () => {
    const f = fixture();
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.stored).toEqual([]);
    expect(f.memory()).toEqual({ token: 'token-1', lastSessionStart: null });
  });

  it('reads every session again once a series is newly granted, after the changes', async () => {
    const readSessions = onePage(session('a', 1000), session('d', 4000));
    const f = fixture({
      seriesGranted: async () => ['HeartRate', 'Power'],
      readSessions,
      readChanges: jest.fn(async () => ({
        upserted: [],
        deletedIds: ['gone'],
        nextToken: 'token-3',
        expired: false,
      })),
    });
    await f.state.save({ token: 'token-2', lastSessionStart: 4000, seriesGranted: ['Power'] });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.removed.map((r) => r.id)).toEqual(['gone']);
    expect(readSessions).toHaveBeenCalledTimes(1);
    expect(readSessions).toHaveBeenCalledWith(expect.objectContaining({ fromUnix: undefined }));
    expect(f.stored.map((s) => s.json.recordId)).toEqual(['a', 'd']);
    expect(f.memory()).toEqual({
      token: 'token-1',
      lastSessionStart: 4000,
      seriesGranted: ['HeartRate', 'Power'],
    });

    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(readSessions).toHaveBeenCalledTimes(1);
  });

  it('reads all history once, with no start bound, when the history grant arrives', async () => {
    let history = false;
    const readSessions = onePage(session('a', 1000), session('d', 4000));
    const f = fixture({
      seriesGranted: async () => ['HeartRate', 'Power'],
      historyGranted: async () => history,
      readSessions,
    });
    await f.state.save({
      token: 'token-2',
      lastSessionStart: 4000,
      seriesGranted: ['HeartRate', 'Power'],
    });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(readSessions).not.toHaveBeenCalled();

    history = true;
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(readSessions).toHaveBeenCalledTimes(1);
    expect(readSessions).toHaveBeenCalledWith(expect.objectContaining({ fromUnix: undefined }));
    expect(f.memory().seriesGranted).toEqual(['HeartRate', 'Power', 'ReadHealthDataHistory']);

    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(readSessions).toHaveBeenCalledTimes(1);
  });

  it('reads every session again once when the saved state records no series', async () => {
    const readSessions = onePage(session('a', 1000));
    const f = fixture({ seriesGranted: async () => ['HeartRate'], readSessions });
    await f.state.save({ token: 'token-2', lastSessionStart: 1000 });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(readSessions).toHaveBeenCalledTimes(1);
    expect(f.memory().seriesGranted).toEqual(['HeartRate']);
  });

  vaultIt('reads every session again when a series is taken away and granted back', async () => {
    let granted = ['Power'];
    const readSessions = onePage(session('a', 1000));
    const f = fixture({ seriesGranted: async () => granted, readSessions });
    await f.state.save({
      token: 'token-2',
      lastSessionStart: 1000,
      seriesGranted: ['HeartRate', 'Power'],
    });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(readSessions).not.toHaveBeenCalled();
    expect(f.memory().seriesGranted).toEqual(['Power']);

    granted = ['HeartRate', 'Power'];
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(readSessions).toHaveBeenCalledTimes(1);
  });

  vaultIt('keeps the series owed when the read again fails', async () => {
    const f = fixture({
      seriesGranted: async () => ['HeartRate'],
      readSessions: onePage(session('a', 1000)),
    });
    f.engine.storeHealthSession.mockRejectedValueOnce(new Error('disk full'));
    await f.state.save({ token: 'token-2', lastSessionStart: 1000 });
    await expect(syncHealthConnect(f.platform, f.engine, f.state)).rejects.toThrow('disk full');
    expect(f.memory().seriesGranted).toBeUndefined();
  });

  vaultIt('a saved state keeps the series it was read with', async () => {
    mockSettings.set(
      'health_connect_sync_state',
      JSON.stringify({
        token: 'token-2',
        lastSessionStart: 3000,
        seriesGranted: ['HeartRate', 7],
        layout: 3,
      })
    );
    expect(await healthConnectSyncSettings.load()).toEqual({
      token: 'token-2',
      lastSessionStart: 3000,
      seriesGranted: ['HeartRate'],
    });
  });

  it('reads a sync state saved before the series went apart as a first read, once', async () => {
    mockSettings.set(
      'health_connect_sync_state',
      JSON.stringify({ token: 'token-2', lastSessionStart: 3000 })
    );
    const readSessions = jest.fn(async () => ({
      sessions: [session('a', 1000)],
      nextPageToken: undefined,
    }));
    const f = fixture({ readSessions });
    await syncHealthConnect(f.platform, f.engine, healthConnectSyncSettings);
    expect(readSessions).toHaveBeenCalledTimes(1);
    expect(f.platform.readChanges).not.toHaveBeenCalled();
    expect(f.stored.map((s) => s.json.recordId)).toEqual(['a']);

    await syncHealthConnect(f.platform, f.engine, healthConnectSyncSettings);
    expect(readSessions).toHaveBeenCalledTimes(1);
    expect(f.platform.readChanges).toHaveBeenCalledWith('token-1', true);
  });

  describe('sessions stored in the last two days', () => {
    const readings = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ startMs: 1_000_000 + i * 1000, value: 120 + i }));

    it('are handed over again when the engine names them, with the series now written', async () => {
      const f = fixture({
        readSession: jest.fn(async (id: string) => session(id, 1000, { heartRate: readings(6) })),
      });
      f.engine.recentHealthSessions.mockResolvedValue(['a']);
      await f.state.save({ token: 'token-1', lastSessionStart: 1000 });

      await syncHealthConnect(f.platform, f.engine, f.state);

      expect(f.engine.recentHealthSessions).toHaveBeenCalledWith(
        HEALTH_CONNECT_SOURCE,
        expect.any(Number)
      );
      expect(f.stored.map((s) => [s.json.recordId, s.json.heartRate.length])).toEqual([['a', 6]]);
      expect(f.memory().token).toBe('token-2');
    });

    it('are not read again when the same read already handed them over as changes', async () => {
      const f = fixture({
        readChanges: jest.fn(async () => ({
          upserted: [session('a', 1000)],
          deletedIds: [],
          nextToken: 'token-2',
          expired: false,
        })),
      });
      f.engine.recentHealthSessions.mockResolvedValue(['a', 'b']);
      await f.state.save({ token: 'token-1', lastSessionStart: 1000 });

      await syncHealthConnect(f.platform, f.engine, f.state);

      expect(f.platform.readSession).not.toHaveBeenCalledWith('a');
      expect(f.stored.map((s) => s.json.recordId)).toEqual(['a', 'b']);
    });

    it('are passed over when the platform no longer holds the session', async () => {
      const f = fixture({
        readSession: jest.fn(async (id: string) => {
          if (id === 'gone') throw new SessionGoneError(id);
          return session(id, 1000);
        }),
      });
      f.engine.recentHealthSessions.mockResolvedValue(['gone', 'b']);
      await f.state.save({ token: 'token-1', lastSessionStart: 1000 });

      await syncHealthConnect(f.platform, f.engine, f.state);

      expect(f.stored.map((s) => s.json.recordId)).toEqual(['b']);
      expect(f.memory().token).toBe('token-2');
    });

    it('reject the read with the token unmoved when a session cannot be read for another reason', async () => {
      const f = fixture({
        readSession: jest.fn(async () => {
          throw new Error('the series read failed');
        }),
      });
      f.engine.recentHealthSessions.mockResolvedValue(['a']);
      await f.state.save({ token: 'token-1', lastSessionStart: 1000 });

      await expect(syncHealthConnect(f.platform, f.engine, f.state)).rejects.toThrow(
        'the series read failed'
      );
      expect(f.memory().token).toBe('token-1');
    });

    it('are read again after a first read too, before the token is saved', async () => {
      const f = fixture({
        readSessions: jest.fn(async () => ({
          sessions: [session('a', 1000)],
          nextPageToken: undefined,
        })),
        readSession: jest.fn(async (id: string) => session(id, 1000, { heartRate: readings(6) })),
      });
      f.engine.recentHealthSessions.mockResolvedValue(['b']);

      await syncHealthConnect(f.platform, f.engine, f.state);

      expect(f.stored.map((s) => s.json.recordId)).toEqual(['a', 'b']);
    });
  });
});

const UTC = { id: 'Z', totalSeconds: 0 };
const at = (iso: string) => `2026-03-${iso}:00.000Z`;

const night = (start: string, end: string, stages: [string, string, number][] = []) => ({
  startTime: at(start),
  endTime: at(end),
  startZoneOffset: UTC,
  endZoneOffset: UTC,
  stages: stages.map(([s, e, stage]) => ({ startTime: at(s), endTime: at(e), stage })),
});

const RECORDS: Record<string, unknown[]> = {
  SleepSession: [
    // Light before midnight, an hour awake, deep after it.
    night('09T22:00', '10T06:00', [
      ['09T22:00', '09T23:00', 4],
      ['09T23:00', '10T00:00', 1],
      ['10T00:00', '10T06:00', 5],
    ]),
    // A second app recorded part of the same night.
    night('10T01:00', '10T05:00'),
    night('10T23:00', '11T06:00'),
  ],
  HeartRateVariabilityRmssd: [
    { time: at('10T06:00'), zoneOffset: UTC, heartRateVariabilityMillis: 50 },
    { time: at('10T06:05'), zoneOffset: UTC, heartRateVariabilityMillis: 60 },
  ],
  RestingHeartRate: [{ time: at('11T06:00'), zoneOffset: UTC, beatsPerMinute: 48 }],
  Weight: [{ time: at('10T07:00'), zoneOffset: UTC, weight: { inKilograms: 70.5 } }],
  // Two intervals of one day; a third on the next.
  Steps: [
    { startTime: at('10T08:00'), endTime: at('10T09:00'), startZoneOffset: UTC, count: 3000 },
    { startTime: at('10T17:00'), endTime: at('10T18:00'), startZoneOffset: UTC, count: 4500 },
    { startTime: at('11T08:00'), endTime: at('11T09:00'), startZoneOffset: UTC, count: 1200 },
  ],
};

function wellnessFixture(granted = Object.keys(RECORDS), since: string | null = null) {
  const handed: PlatformWellnessRead[] = [];
  const engine = {
    storeHealthPlatformReadings: jest.fn(
      async (read: PlatformWellnessRead): Promise<PlatformWellnessStored> => {
        handed.push(read);
        return { watermark: '2026-03-12' };
      }
    ),
  };
  let cursor = since;
  let kinds: string[] | null = null;
  const store = {
    load: async () => cursor,
    save: async (day: string) => {
      cursor = day;
    },
    loadKinds: async () => kinds,
    saveKinds: async (held: string[]) => {
      kinds = held;
    },
  };
  const api = {
    getGrantedPermissions: jest.fn(async () =>
      granted.map((recordType) => ({ accessType: 'read', recordType }))
    ),
    readRecords: jest.fn(async (type: string) => ({ records: RECORDS[type] ?? [] })),
  } as unknown as HealthConnectApi;
  return {
    api,
    engine,
    store,
    handed,
    cursor: () => cursor,
    setGranted: (types: string[]) => {
      (api.getGrantedPermissions as jest.Mock).mockResolvedValue(
        types.map((recordType) => ({ accessType: 'read', recordType }))
      );
    },
  };
}

const unixAt = (iso: string) => Date.parse(at(iso)) / 1000;
const read = (iso: string, value: number) => ({ unix: unixAt(iso), utcOffsetSecs: 0, value });
const span = (start: string, end: string, nightEnd: string) => ({
  startUnix: unixAt(start),
  endUnix: unixAt(end),
  utcOffsetSecs: 0,
  nightEndUnix: unixAt(nightEnd),
});

describe('syncHealthConnectWellness', () => {
  it('hands every granted type to the engine, a night as its asleep stages', async () => {
    const f = wellnessFixture();
    await syncHealthConnectWellness(f.api, f.engine, f.store, '2026-03-12');
    expect(f.handed).toEqual([
      {
        restingHr: [read('11T06:00', 48)],
        hrv: [read('10T06:00', 50), read('10T06:05', 60)],
        bodyMass: [read('10T07:00', 70.5)],
        sleep: [
          // The light and deep stages, the awake hour left out.
          span('09T22:00', '09T23:00', '10T06:00'),
          span('10T00:00', '10T06:00', '10T06:00'),
          // A session with no stages counts whole.
          span('10T01:00', '10T05:00', '10T05:00'),
          span('10T23:00', '11T06:00', '11T06:00'),
        ],
        steps: [read('10T08:00', 3000), read('10T17:00', 4500), read('11T08:00', 1200)],
        hrvMethod: 'rmssd',
        zones: [],
        today: '2026-03-12',
        scopeKinds: ['restingHr', 'hrv', 'sleep', 'weight', 'steps'],
        scopeEarliest: '2026-02-10',
      },
    ]);
    expect(f.cursor()).toBe('2026-03-12');
  });

  it('reads only the granted record types', async () => {
    const f = wellnessFixture(['Weight', 'ExerciseSession']);
    await syncHealthConnectWellness(f.api, f.engine, f.store, '2026-03-12');
    expect(f.handed).toEqual([
      expect.objectContaining({
        restingHr: [],
        hrv: [],
        bodyMass: [read('10T07:00', 70.5)],
        sleep: [],
        steps: [],
      }),
    ]);
  });

  it('reads and writes nothing with no wellness type granted', async () => {
    const f = wellnessFixture(['ExerciseSession']);
    await syncHealthConnectWellness(f.api, f.engine, f.store, '2026-03-12');
    expect(f.api.readRecords).not.toHaveBeenCalled();
    expect(f.handed).toEqual([]);
  });

  it('reads the whole history of a type granted after the cursor moved', async () => {
    const f = wellnessFixture(['Weight']);
    await syncHealthConnectWellness(f.api, f.engine, f.store, '2026-03-12');
    expect(f.cursor()).toBe('2026-03-12');

    f.setGranted(['Weight', 'SleepSession']);
    await syncHealthConnectWellness(f.api, f.engine, f.store, '2026-03-12');
    // A whole read keeps every day and moves no held watermark back.
    expect(f.handed[1]).not.toHaveProperty('sinceDate');
    expect(f.handed[1]?.sleep).toHaveLength(4);
    const sleepReads = (f.api.readRecords as jest.Mock).mock.calls.filter(
      ([type]) => type === 'SleepSession'
    );
    expect(sleepReads[0][1].timeRangeFilter.startTime).toBe('1970-01-01T00:00:00.000Z');

    // Held now, so the next read is the trailing window again.
    await syncHealthConnectWellness(f.api, f.engine, f.store, '2026-03-12');
    expect(f.handed[2]).toMatchObject({ sinceDate: '2026-02-26', watermark: '2026-03-12' });
    const later = (f.api.readRecords as jest.Mock).mock.calls.filter(
      ([type]) => type === 'SleepSession'
    );
    expect(later[1][1].timeRangeFilter.startTime).not.toBe('1970-01-01T00:00:00.000Z');
  });

  it('reads the whole history once when the history grant arrives after the cursor moved', async () => {
    const f = wellnessFixture();
    await syncHealthConnectWellness(f.api, f.engine, f.store, '2026-03-12');
    (f.api.readRecords as jest.Mock).mockClear();

    f.setGranted([...Object.keys(RECORDS), 'ReadHealthDataHistory']);
    await syncHealthConnectWellness(f.api, f.engine, f.store, '2026-03-12');
    const calls = (f.api.readRecords as jest.Mock).mock.calls as unknown as [
      string,
      { timeRangeFilter: { startTime?: string } },
    ][];
    expect(calls.length).toBeGreaterThan(0);

    (f.api.readRecords as jest.Mock).mockClear();
    await syncHealthConnectWellness(f.api, f.engine, f.store, '2026-03-12');
    const again = (f.api.readRecords as jest.Mock).mock.calls as unknown as typeof calls;
    expect(again[0][1].timeRangeFilter.startTime).not.toBe(calls[0][1].timeRangeFilter.startTime);
  });

  it('reads the whole history once when Android reports the grant the library does not list', async () => {
    const f = wellnessFixture();
    await syncHealthConnectWellness(f.api, f.engine, f.store, '2026-03-12');
    (f.api.readRecords as jest.Mock).mockClear();

    f.api.historyAllowed = async () => true;
    await syncHealthConnectWellness(f.api, f.engine, f.store, '2026-03-12');
    const calls = (f.api.readRecords as jest.Mock).mock.calls as unknown as [
      string,
      { timeRangeFilter: { startTime?: string } },
    ][];
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[0][1].timeRangeFilter.startTime).toBe('1970-01-01T00:00:00.000Z');
  });

  it('keeps the cursor when the engine refuses the read', async () => {
    const f = wellnessFixture(undefined, '2026-03-10');
    f.engine.storeHealthPlatformReadings.mockRejectedValueOnce(new Error('disk full'));
    await expect(syncHealthConnectWellness(f.api, f.engine, f.store, '2026-03-12')).rejects.toThrow(
      'disk full'
    );
    expect(f.cursor()).toBe('2026-03-10');
  });
});
