/**
 * Scenario: the preview pool's queue, retries, throttle and timers run on a
 * clock the test holds, with no WebView behind the workers.
 * Expected behaviour: a tile server's throttle stops the whole pool for a wait
 * that doubles while throttles keep arriving, and `dispose()` takes every timer
 * the pool armed with it.
 */

import { createSnapshotPool, type SnapshotPool } from '@/features/maps/lib/snapshotPool';
import type { SnapshotRequest } from '@/features/maps/lib/htmlBuilders/terrainSnapshotScripts';
import { MAX_SCROLL_HOLD_MS } from '@/features/maps/lib/snapshotQueue';

jest.mock('@/features/maps/lib/storage/terrainPreviewCache', () => ({
  hasTerrainPreview: () => false,
  isTerrainPreviewDowngraded: () => false,
  saveTerrainPreview: jest.fn(async () => 'file:///snap.jpg'),
}));

const THROTTLE_BACKOFF_MS = 30000;

/** A clock and a timer queue that move only when the test says so. */
function fakeClock() {
  let at = 0;
  let seq = 0;
  const timers = new Map<number, { due: number; run: () => void }>();
  return {
    now: () => at,
    schedule: (run: () => void, ms: number) => {
      seq += 1;
      const id = seq;
      timers.set(id, { due: at + ms, run });
      return () => {
        timers.delete(id);
      };
    },
    pending: () => timers.size,
    advance(ms: number) {
      const end = at + ms;
      for (;;) {
        let next: [number, { due: number; run: () => void }] | null = null;
        for (const entry of timers) {
          if (entry[1].due > end) continue;
          if (next === null || entry[1].due < next[1].due) next = entry;
        }
        if (next === null) break;
        timers.delete(next[0]);
        at = next[1].due;
        next[1].run();
      }
      at = end;
    },
  };
}

const request = (activityId: string): SnapshotRequest => ({
  activityId,
  coordinates: [
    [8.7, 47.5],
    [8.72, 47.52],
  ],
  camera: { center: [8.71, 47.51], zoom: 12, pitch: 0, bearing: 0 },
  mapStyle: 'light',
  flat: true,
});

describe('createSnapshotPool', () => {
  let clock: ReturnType<typeof fakeClock>;
  let rendered: string[];
  let pool: SnapshotPool;

  beforeEach(() => {
    clock = fakeClock();
    rendered = [];
    pool = createSnapshotPool({
      now: clock.now,
      schedule: clock.schedule,
      host: {
        inject: (_workerId, script) => {
          const named = /"activityId":"([^"]+)"/.exec(script);
          if (named) rendered.push(named[1]);
        },
        reload: () => {},
        viewsChanged: () => {},
      },
    });
  });

  afterEach(() => {
    pool.dispose();
  });

  const throttle = (activityId: string, gen: number) =>
    pool.snapshotError(0, {
      activityId,
      gen,
      error: 'Tile errors: 2',
      tileErrors: 2,
      tileThrottles: 2,
    });

  it('waits out a throttle, and twice as long when the server throttles again', () => {
    pool.mapReady(0);
    pool.requestSnapshot(request('a0'));
    pool.requestSnapshot(request('a1'));
    expect(rendered).toEqual(['a0']);

    throttle('a0', 1);
    clock.advance(THROTTLE_BACKOFF_MS - 1);
    expect(rendered).toEqual(['a0']);

    clock.advance(1);
    expect(rendered).toEqual(['a0', 'a0']);

    throttle('a0', 2);
    clock.advance(THROTTLE_BACKOFF_MS * 2 - 1);
    expect(rendered).toEqual(['a0', 'a0']);

    clock.advance(1);
    expect(rendered).toEqual(['a0', 'a0', 'a1']);
  });

  it('starts the ladder again once a render gets through', () => {
    pool.mapReady(0);
    pool.requestSnapshot(request('a0'));
    pool.requestSnapshot(request('a1'));
    throttle('a0', 1);
    clock.advance(THROTTLE_BACKOFF_MS);
    pool.snapshot(0, { activityId: 'a0', base64: 'AAAA', gen: 2 });
    expect(rendered).toEqual(['a0', 'a0', 'a1']);

    throttle('a1', 3);
    clock.advance(THROTTLE_BACKOFF_MS);

    expect(rendered).toEqual(['a0', 'a0', 'a1', 'a1']);
  });

  it('leaves no timer pending once disposed', () => {
    pool.mapReady(0);
    pool.mapReady(1);
    pool.requestSnapshot(request('a0'));
    pool.requestSnapshot(request('a1'));
    pool.requestSnapshot(request('a2'));
    throttle('a0', 1);
    pool.holdForScroll(true);
    expect(clock.pending()).toBeGreaterThan(0);

    pool.dispose();

    expect(clock.pending()).toBe(0);
    clock.advance(THROTTLE_BACKOFF_MS + MAX_SCROLL_HOLD_MS);
    expect(rendered).toEqual(['a0', 'a1']);
  });

  it('leaves the idle recycle and a rebuild deadline behind it once disposed', () => {
    pool.mapReady(0);
    pool.requestSnapshot(request('a0'));
    pool.snapshot(0, { activityId: 'a0', base64: 'AAAA', gen: 1 });
    expect(clock.pending()).toBe(1);
    clock.advance(10000);
    expect(clock.pending()).toBe(1);

    pool.dispose();

    expect(clock.pending()).toBe(0);
  });
});
