/**
 * Scenario: the app reads exercise sessions from the phone's health store and
 * hands each to the engine.
 *
 * Expected behaviour: a first read hands every session once; a later read with
 * a stored token hands only the changes; a deletion reaches the engine by id;
 * an expired token re-reads from the last stored session start; a session
 * whose route was not granted still stores, without positions.
 */
import {
  HEALTH_CONNECT_SOURCE,
  joinSamples,
  syncHealthConnect,
  type HealthPlatform,
  type HealthSyncState,
  type PlatformSession,
} from '@/features/health/lib/healthConnectSync';

function session(
  id: string,
  startUnix: number,
  extra: Partial<PlatformSession> = {}
): PlatformSession {
  return {
    id,
    kind: 'BIKING',
    startUnix,
    endUnix: startUnix + 60,
    utcOffsetSecs: 3600,
    route: [{ unix: startUnix, lat: 46.5, lon: 7.25, altitude: 500 }],
    heartRate: [{ unix: startUnix, value: 120 }],
    power: [],
    speed: [],
    cadence: [],
    distance: [],
    laps: [],
    ...extra,
  };
}

function fixture(overrides: Partial<HealthPlatform> = {}) {
  const stored: {
    source: string;
    json: Record<string, unknown> & { samples: Record<string, unknown>[]; recordId: string };
  }[] = [];
  const removed: { source: string; id: string }[] = [];
  const engine = {
    storeHealthSession: jest.fn(async (source: string, json: string) => {
      stored.push({ source, json: JSON.parse(json) });
    }),
    removeHealthSession: jest.fn(async (source: string, id: string) => {
      removed.push({ source, id });
    }),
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

  it('re-reads from the last stored session start when the token expired', async () => {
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
    await f.state.save({ token: 'old', lastSessionStart: 3000 });
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(readSessions).toHaveBeenCalledWith(
      expect.objectContaining({ fromUnix: 3000, includeRoute: true })
    );
    expect(f.stored.map((s) => s.json.recordId)).toEqual(['c']);
    expect(f.memory().token).toBe('token-1');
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
    expect(f.stored[0].json.samples[0].lat).toBeUndefined();
    expect(f.stored[0].json.samples[0].heartRate).toBe(120);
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

  it('reads nothing and stores nothing for an empty first read', async () => {
    const f = fixture();
    await syncHealthConnect(f.platform, f.engine, f.state);
    expect(f.stored).toEqual([]);
    expect(f.memory()).toEqual({ token: 'token-1', lastSessionStart: null });
  });
});

describe('joinSamples', () => {
  it('joins series by second, in time order, leaving absent series unset', () => {
    const joined = joinSamples(
      session('a', 1000, {
        route: [{ unix: 1001, lat: 1, lon: 2 }],
        heartRate: [
          { unix: 1001, value: 130 },
          { unix: 1000, value: 120 },
        ],
        power: [{ unix: 1001, value: 200 }],
      })
    );
    expect(joined.map((s) => s.unix)).toEqual([1000, 1001]);
    expect(joined[0]).toEqual({ unix: 1000, heartRate: 120 });
    expect(joined[1]).toEqual({ unix: 1001, lat: 1, lon: 2, heartRate: 130, power: 200 });
  });
});
