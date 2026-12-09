/**
 * Scenario: the app reads workouts from the phone's health store a page at a
 * time and hands each to the engine.
 *
 * Expected behaviour: a first read hands every workout once, paged, and keeps
 * the anchor of each stored page; a later read with the stored anchor hands
 * only the changes; a deletion reaches the engine by id; a workout with no
 * route stores; an unmapped activity type is stored as a generic activity; a
 * page that fails to store leaves the anchor where the last good page put it.
 */
import {
  APPLE_HEALTH_SOURCE,
  appleSportKind,
  syncAppleHealth,
  type AppleHealthPlatform,
  type AppleWorkout,
  type AppleWorkoutPage,
} from '../lib/appleHealthSync';

function workout(uuid: string, startUnix: number, extra: Partial<AppleWorkout> = {}): AppleWorkout {
  return {
    uuid,
    activityType: 'cycling',
    startUnix,
    endUnix: startUnix + 60,
    utcOffsetSecs: 3600,
    route: [{ unix: startUnix, lat: 46.5, lon: 7.25 }],
    heartRate: [{ unix: startUnix, value: 120 }],
    power: [],
    speed: [],
    cadence: [],
    distance: [],
    elevation: [],
    laps: [],
    ...extra,
  };
}

function page(extra: Partial<AppleWorkoutPage> = {}): AppleWorkoutPage {
  return { added: [], deletedUuids: [], nextAnchor: 'a1', hasMore: false, ...extra };
}

function fixture(pages: AppleWorkoutPage[], anchor: string | null = null) {
  const stored: { source: string; json: Record<string, any> }[] = [];
  const removed: { source: string; id: string }[] = [];
  const engine = {
    storeHealthSession: jest.fn(async (source: string, json: string) => {
      stored.push({ source, json: JSON.parse(json) });
    }),
    removeHealthSession: jest.fn(async (source: string, id: string) => {
      removed.push({ source, id });
    }),
  };
  let memory = anchor;
  const store = {
    load: jest.fn(async () => memory),
    save: jest.fn(async (next: string) => {
      memory = next;
    }),
  };
  const queue = [...pages];
  const platform: AppleHealthPlatform = {
    routeGranted: async () => true,
    readPage: jest.fn(async () => queue.shift() ?? page()),
  };
  return { stored, removed, engine, store, platform, anchor: () => memory };
}

describe('syncAppleHealth', () => {
  it('hands every workout once on a first read, one page at a time', async () => {
    const f = fixture([
      page({ added: [workout('a', 1000), workout('b', 2000)], nextAnchor: 'a1', hasMore: true }),
      page({ added: [workout('c', 3000)], nextAnchor: 'a2' }),
    ]);
    await syncAppleHealth(f.platform, f.engine, f.store);
    expect(f.stored.map((s) => s.json.recordId)).toEqual(['a', 'b', 'c']);
    expect(f.stored.every((s) => s.source === APPLE_HEALTH_SOURCE)).toBe(true);
    expect(f.platform.readPage).toHaveBeenNthCalledWith(1, { anchor: null, includeRoute: true });
    expect(f.platform.readPage).toHaveBeenNthCalledWith(2, { anchor: 'a1', includeRoute: true });
    expect(f.anchor()).toBe('a2');
  });

  it('hands only the changes when an anchor is stored', async () => {
    const f = fixture([page({ added: [workout('d', 4000)], nextAnchor: 'a9' })], 'a2');
    await syncAppleHealth(f.platform, f.engine, f.store);
    expect(f.platform.readPage).toHaveBeenCalledWith({ anchor: 'a2', includeRoute: true });
    expect(f.stored.map((s) => s.json.recordId)).toEqual(['d']);
    expect(f.anchor()).toBe('a9');
  });

  it('sends a deletion to the engine by id', async () => {
    const f = fixture([page({ deletedUuids: ['gone'], nextAnchor: 'a3' })], 'a2');
    await syncAppleHealth(f.platform, f.engine, f.store);
    expect(f.removed).toEqual([{ source: APPLE_HEALTH_SOURCE, id: 'gone' }]);
    expect(f.anchor()).toBe('a3');
  });

  it('stores a workout whose route was not granted, without positions', async () => {
    const f = fixture([page({ added: [workout('a', 1000)] })]);
    f.platform.routeGranted = async () => false;
    await syncAppleHealth(f.platform, f.engine, f.store);
    expect(f.platform.readPage).toHaveBeenCalledWith({ anchor: null, includeRoute: false });
    expect(f.stored).toHaveLength(1);
  });

  it('stores a workout with no route', async () => {
    const f = fixture([page({ added: [workout('a', 1000, { route: [] })] })]);
    await syncAppleHealth(f.platform, f.engine, f.store);
    const samples = f.stored[0]!.json.samples as Record<string, unknown>[];
    expect(samples).toEqual([{ unix: 1000, heartRate: 120 }]);
  });

  it('joins the elevation series onto the samples and hands laps over', async () => {
    const f = fixture([
      page({
        added: [
          workout('a', 1000, {
            route: [],
            heartRate: [],
            elevation: [{ unix: 1000, value: 512 }],
            laps: [{ startUnix: 1000, elapsedSecs: 30 }],
          }),
        ],
      }),
    ]);
    await syncAppleHealth(f.platform, f.engine, f.store);
    expect(f.stored[0]!.json.samples).toEqual([{ unix: 1000, altitude: 512 }]);
    expect(f.stored[0]!.json.laps).toEqual([{ startUnix: 1000, elapsedSecs: 30 }]);
    expect(f.stored[0]!.json.kind).toBe('Biking');
  });

  it('keeps the anchor of the last stored page when a later page fails', async () => {
    const f = fixture([
      page({ added: [workout('a', 1000)], nextAnchor: 'a1', hasMore: true }),
      page({ added: [workout('b', 2000)], nextAnchor: 'a2' }),
    ]);
    f.engine.storeHealthSession.mockImplementation(async (_s: string, json: string) => {
      if (JSON.parse(json).recordId === 'b') throw new Error('disk full');
    });
    await expect(syncAppleHealth(f.platform, f.engine, f.store)).rejects.toThrow('disk full');
    expect(f.anchor()).toBe('a1');
  });
});

describe('appleSportKind', () => {
  it('maps known types and never drops an unmapped one', () => {
    expect(appleSportKind('running')).toBe('Running');
    expect(appleSportKind('traditionalStrengthTraining')).toBe('StrengthTraining');
    expect(appleSportKind('pickleball')).toBe('Other');
  });
});
