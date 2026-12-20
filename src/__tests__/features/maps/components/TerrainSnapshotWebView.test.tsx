import React from 'react';
import { View, StyleSheet } from 'react-native';
import { act, render } from '@testing-library/react-native';
import {
  TerrainSnapshotWebView,
  type TerrainSnapshotWebViewRef,
} from '@/features/maps/components/TerrainSnapshotWebView';
import {
  MAX_SCROLL_HOLD_MS,
  MAX_UPGRADE_ATTEMPTS,
  fallbackRequest,
  requestKey,
  allowUpgradeAttempt,
  upgradesUnlockedBy,
  admitToQueue,
  recordOwedDrape,
  retryRequests,
} from '@/features/maps/lib/snapshotQueue';
import type { SnapshotRequest } from '@/features/maps/lib/htmlBuilders/terrainSnapshotScripts';
import { buildRecycleSnapshotMapScript } from '@/features/maps/lib/htmlBuilders/snapshotWorker';
import { saveTerrainPreview } from '@/features/maps/lib/storage/terrainPreviewCache';
import { subscribeSnapshotFailure } from '@/features/maps/lib/terrainSnapshotEvents';
import type { SnapshotQueueEvent } from '@/features/maps/lib/snapshotQueueTrace';
import {
  clearFFIMetrics,
  getFFIMetricsSummary,
  setAppMetricsEnabled,
} from '@/shared/debug/renderTimer';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-native-webview', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-webview', [
    () => ({
      get WebView() {
        return mockWebView;
      },
    }),
  ])
);

jest.mock('@/features/maps/lib/storage/terrainPreviewCache', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/terrainPreviewCache',
    [
      () => ({
        hasTerrainPreview: (id: string, style: string, is3D: boolean) =>
          mockCacheById ? mockCached.has(id) : mockCached.has(`${id}_${style}_${is3D}`),
        isTerrainPreviewDowngraded: (id: string, style: string, is3D: boolean) =>
          mockCacheById ? mockCached.has(id) : mockDowngraded.has(`${id}_${style}_${is3D}`),
        saveTerrainPreview: jest.fn(async () => 'file:///snap.jpg'),
      }),
      () => jest.requireActual('@/features/maps/lib/storage/terrainPreviewCache'),
    ]
  )
);

jest.mock('@/features/maps/lib/storage/tileCacheSettings', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/tileCacheSettings',
    [
      () => ({
        useTileCacheSettings: () => 64,
      }),
      () => jest.requireActual('@/features/maps/lib/storage/tileCacheSettings'),
    ]
  )
);

jest.mock('@/features/maps/lib/snapshotQueueTrace', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/snapshotQueueTrace',
    [
      () => {
        const actual = jest.requireActual(
          '@/features/maps/lib/snapshotQueueTrace'
        ) as typeof import('@/features/maps/lib/snapshotQueueTrace');
        return {
          ...actual,
          createSnapshotQueueTrace: () => {
            const trace = actual.createSnapshotQueueTrace();
            return {
              ...trace,
              record: (event: Omit<SnapshotQueueEvent, 'at'>, now: number) => {
                mockEvents.push(event);
                trace.record(event, now);
              },
            };
          },
        };
      },
      () => jest.requireActual('@/features/maps/lib/snapshotQueueTrace'),
    ]
  )
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app',
    [
      () => jest.requireActual('@/shared/app'),
      () => ({
        useTheme: () => ({ isDark: false, colors: { background: '#ABCDEF' } }),
      }),
    ],
    1
  )
);

const injected: string[] = [];

let onMessage: ((event: { nativeEvent: { data: string } }) => void) | null = null;

let mounted = 0;

let mountedEver = 0;

const goneHandlers: (() => void)[] = [];

const injectedByWorker: string[][] = [[], []];

let mountIndex = 0;

let reloads = 0;

const mockWebView = React.forwardRef(function MockWebView(
  props: {
    onMessage: (event: { nativeEvent: { data: string } }) => void;
    onRenderProcessGone?: () => void;
  },
  ref: React.Ref<{ injectJavaScript: (script: string) => void; reload: () => void }>
) {
  onMessage = props.onMessage;
  const slot = React.useRef<number | null>(null);
  if (slot.current === null) {
    slot.current = mountIndex;
    mountIndex += 1;
  }
  const id = slot.current;
  goneHandlers[id] = () => props.onRenderProcessGone?.();
  React.useEffect(() => {
    mounted++;
    mountedEver++;
    return () => {
      mounted--;
    };
  }, []);
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: (script: string) => {
      injected.push(script);
      const named = /"activityId":"([^"]+)"/.exec(script);
      if (named && injectedByWorker[id]) injectedByWorker[id].push(named[1]);
      else if (script === buildRecycleSnapshotMapScript()) injectedByWorker[id]?.push('recycle');
    },
    reload: () => {
      reloads += 1;
    },
  }));
  return <View />;
});

const mockCached = new Set<string>();

const mockDowngraded = new Set<string>();

let mockCacheById = false;

const mockEvents: Omit<SnapshotQueueEvent, 'at'>[] = [];

const post = (payload: Record<string, unknown>) =>
  onMessage?.({ nativeEvent: { data: JSON.stringify(payload) } });

const request = (activityId: string, flat = true): SnapshotRequest => ({
  activityId,
  coordinates: [
    [8.7, 47.5],
    [8.72, 47.52],
  ],
  camera: { center: [8.71, 47.51], zoom: 12, pitch: 0, bearing: 0 },
  mapStyle: 'light',
  flat,
});

const rendered = () =>
  injected
    .map((script) => /"activityId":"([^"]+)"/.exec(script)?.[1])
    .filter((id): id is string => !!id);

const eventsOf = (kind: SnapshotQueueEvent['kind']) => mockEvents.filter((e) => e.kind === kind);

const watchdogFired = () => eventsOf('watchdogFired').map((e) => e.detail);

let failures: string[] = [];

let unsubscribes: (() => void)[] = [];

const watchFailures = (...ids: string[]) => {
  for (const id of ids) unsubscribes.push(subscribeSnapshotFailure(id, () => failures.push(id)));
};

const savedIds = () => (saveTerrainPreview as jest.Mock).mock.calls.map((call) => call[0]);

const SNAPSHOT_TIMEOUT_MS = 8000;

const MAX_QUEUE_SIZE = 30;

const STALENESS_TIMEOUT_MS = 15000;

const RETRY_DELAY_MS = 2000;

const THROTTLE_BACKOFF_MS = 30000;

afterAll(settleVariants);

describe('TerrainSnapshotWebView', () => {
  beforeAll(() => {
    useVariant('react-native-webview', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    useVariant('@/features/maps/lib/storage/tileCacheSettings', 0);
    useVariant('@/features/maps/lib/snapshotQueueTrace', 0);
    useVariant('@/shared/app', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /** Every WebView ever mounted, so a remount shows even when the live count is unchanged. */

  /** Each worker's render-process-gone handler, by mount slot. */

  /** Which activity each worker was asked to render, in order, by mount slot. */

  /** Pages reloaded in place, which is how a renderer restart comes back off Android. */

  // A getter, because the factory is hoisted above this file's own bindings and
  // the component below is one of them.

  // The drape fallback describe keys the cache on the activity alone and reads a
  // cached entry as a downgraded one. Every other describe keys it on the
  // activity, style and mode, and reads downgrades from their own set.

  // Every event the pool records, unbounded, since the trace itself keeps only
  // the last few dozen.

  /** Every request the pool has handed to a worker so far, oldest first. */

  /** What each watchdog firing failed, oldest first. An empty list is a disarmed watchdog. */

  /** Record every failure the pool emits for these cards. */

  /** The component's own timeouts and caps. */

  beforeEach(() => {
    injected.length = 0;
    mounted = 0;
    mountedEver = 0;
    goneHandlers.length = 0;
    mountIndex = 0;
    reloads = 0;
    injectedByWorker[0] = [];
    injectedByWorker[1] = [];
    mockCached.clear();
    mockDowngraded.clear();
    mockCacheById = false;
    mockEvents.length = 0;
    (saveTerrainPreview as jest.Mock).mockClear();
    failures = [];
    unsubscribes = [];
  });

  afterEach(() => {
    unsubscribes.forEach((off) => off());
  });

  /**
   * Scenario: a card re-requests a preview that keeps failing while a worker is
   * busy, so the idle drain never runs and every failure lands in the failed set
   * again, each copy carrying its full coordinate array.
   * Expected behaviour: the set holds one entry per request whatever the failure
   * count, it is capped, and a drain queues each entry once.
   */

  describe('the failed set holds one entry per request', () => {
    // The in-flight retry is delayed to let the tile servers recover, so a posted
    // failure only reaches the pool once that timer has run.
    const post = (payload: Record<string, unknown>) => {
      onMessage?.({ nativeEvent: { data: JSON.stringify(payload) } });
      jest.advanceTimersByTime(2000);
    };

    /** Every render the pool has queued, which is what a drain adds to. */
    const queued = () => eventsOf('enqueue').length;

    /**
     * A request already at the last rung of the retry ladder, so one error sends it
     * straight to the failed set with no delayed in-flight retry. That keeps the
     * fake clock still, which matters: the pool's own timeouts would otherwise free
     * the worker this file holds busy and let the idle drain run.
     */
    const exhausted = (activityId: string, flat = true): SnapshotRequest => ({
      ...request(activityId, flat),
      _retryAttempt: 1,
    });

    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    /** Occupy worker 0 and never answer for it, so the queue is never idle. */
    const holdAWorkerBusy = () => pool().requestSnapshot(exhausted('held'));

    /** Fail `activityId` on the free worker without moving the clock. */
    const fail = (activityId: string, flat = true, mapStyle: 'light' | 'satellite' = 'light') => {
      pool().requestSnapshot({ ...exhausted(activityId, flat), mapStyle });
      onMessage?.({
        nativeEvent: {
          data: JSON.stringify({ type: 'snapshotError', workerId: 1, activityId, error: 'tiles' }),
        },
      });
    };

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      await render(<TerrainSnapshotWebView ref={ref} />);
      post({ type: 'mapReady', workerId: 0 });
      post({ type: 'mapReady', workerId: 1 });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('queues one retry after fifty failures of the same request', () => {
      holdAWorkerBusy();
      for (let i = 0; i < 50; i++) fail('a1');
      const before = queued();
      const renders = rendered().length;

      pool().retryFailed();

      expect(queued() - before).toBe(1);
      expect(rendered().length - renders).toBe(1);
    });

    // A drape no longer reaches this set at all: one that runs out of retries
    // falls back to a flat stand-in instead of being filed as a failure, so the
    // set only ever holds flat renders. The keying this case was written to
    // protect is unchanged and is asserted directly below, where it cannot go
    // stale behind a scenario that no longer produces it.
    vaultIt('keeps two styles as separate entries', () => {
      holdAWorkerBusy();
      fail('a1', true);
      fail('a1', true, 'satellite');
      const before = queued();

      pool().retryFailed();

      expect(queued() - before).toBe(2);
    });

    it.each([true, false])(
      'keeps a stand-in and a selected flat when the stand-in is first: %s',
      (standInFirst) => {
        const standIn = { ...request('switch'), standIn: true };
        const flat = request('switch');
        const requests = standInFirst ? [standIn, flat] : [flat, standIn];
        requests.forEach((r) => pool().requestSnapshot(r));
        expect(rendered().filter((id) => id === 'switch')).toHaveLength(2);
        pool().requestSnapshot(requests[1]);
        expect(rendered().filter((id) => id === 'switch')).toHaveLength(2);
      }
    );

    vaultIt.each([true, false])(
      'keeps both modes queued when the stand-in is first: %s',
      (standInFirst) => {
        pool().requestSnapshot(request('busy-0'));
        pool().requestSnapshot(request('busy-1'));
        const before = queued();
        const standIn = { ...request('switch'), standIn: true };
        const flat = request('switch');
        const requests = standInFirst ? [standIn, flat] : [flat, standIn];
        requests.forEach((r) => pool().requestSnapshot(r));
        pool().requestSnapshot(requests[1]);
        expect(queued() - before).toBe(2);
      }
    );

    it('gives the stand-in, selected flat and drape separate identities', () => {
      const flat = request('switch');
      expect(
        new Set([
          requestKey(flat),
          requestKey({ ...flat, standIn: true }),
          requestKey({ ...flat, flat: false }),
        ]).size
      ).toBe(3);
    });

    vaultIt('keys the drape and the flat basemap apart, so neither drops the other', () => {
      const flat = request('a1', true);
      const drape = request('a1', false);

      expect(requestKey(flat)).not.toBe(requestKey(drape));
    });

    it('caps the set rather than growing with every distinct activity', () => {
      holdAWorkerBusy();
      for (let i = 0; i < 60; i++) fail(`a${i}`);
      const before = queued();

      pool().retryFailed();

      expect(queued() - before).toBeLessThanOrEqual(30);
    });

    it('drains to empty, so a second drain queues nothing', () => {
      holdAWorkerBusy();
      fail('a1');
      fail('a2');
      pool().retryFailed();
      const before = queued();

      pool().retryFailed();

      expect(queued()).toBe(before);
    });

    vaultIt('queues nothing when nothing has failed', () => {
      holdAWorkerBusy();
      const before = queued();

      pool().retryFailed();

      expect(queued()).toBe(before);
    });
  });

  /**
   * Scenario: the snapshot pool fails a render, and the athlete never pulls to
   * refresh.
   * Expected behaviour: the failure is retried once the queue goes idle, silently
   * and once. Pull-to-refresh is the only other way back, and a card that never
   * gets one keeps the no-map mark for good.
   */

  describe('the snapshot pool retries a failure when the queue goes idle', () => {
    // The in-flight retry is delayed to let the tile servers recover, so a posted
    // failure only reaches the pool once that timer has run.
    const post = (payload: Record<string, unknown>) => {
      onMessage?.({ nativeEvent: { data: JSON.stringify(payload) } });
      jest.advanceTimersByTime(2000);
    };

    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      await render(<TerrainSnapshotWebView ref={ref} />);
      post({ type: 'mapReady', workerId: 0 });
      post({ type: 'mapReady', workerId: 1 });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('re-renders a failed request without a pull to refresh', () => {
      pool().requestSnapshot(request('a1'));
      expect(rendered()).toEqual(['a1']);

      // Two failures: the first is the in-flight retry the error path already
      // does, the second exhausts it and lands in the failed set.
      post({ type: 'snapshotError', workerId: 0, activityId: 'a1', error: 'tiles', gen: 1 });
      post({ type: 'snapshotError', workerId: 0, activityId: 'a1', error: 'tiles', gen: 2 });

      expect(rendered()).toEqual(['a1', 'a1', 'a1']);
    });

    it('retries once and then leaves the card with no map', () => {
      pool().requestSnapshot(request('a1'));
      for (let i = 1; i <= 4; i++) {
        post({ type: 'snapshotError', workerId: 0, activityId: 'a1', error: 'tiles', gen: i });
      }

      expect(rendered().length).toBe(3);
    });

    it('does not retry a request whose preview arrived some other way', () => {
      pool().requestSnapshot(request('a1'));
      post({ type: 'snapshotError', workerId: 0, activityId: 'a1', error: 'tiles', gen: 1 });
      mockCached.add('a1_light_false');
      post({ type: 'snapshotError', workerId: 0, activityId: 'a1', error: 'tiles', gen: 2 });

      expect(rendered()).toEqual(['a1', 'a1']);
    });

    it('still has the request to retry after the idle drain has skipped it', () => {
      pool().requestSnapshot(request('a1'));
      // Three failures: two exhaust the in-flight ladder and land it in the
      // failed map, the third is the idle retry failing in its turn.
      for (let i = 1; i <= 3; i++) {
        post({ type: 'snapshotError', workerId: 0, activityId: 'a1', error: 'tiles', gen: i });
      }
      expect(rendered()).toEqual(['a1', 'a1', 'a1']);

      // The drain that skips a key it has already retried must leave the entry
      // where it found it. Dropping it is what made the card unrecoverable.
      pool().retryFailed();

      expect(rendered()).toEqual(['a1', 'a1', 'a1', 'a1']);
    });

    it('lets the idle drain retry again after a pull to refresh', () => {
      pool().requestSnapshot(request('a1'));
      for (let i = 1; i <= 3; i++) {
        post({ type: 'snapshotError', workerId: 0, activityId: 'a1', error: 'tiles', gen: i });
      }

      // Pull to refresh is the reset: the one idle retry per key is spent, and
      // this is the athlete asking again.
      pool().retryFailed();
      post({ type: 'snapshotError', workerId: 0, activityId: 'a1', error: 'tiles', gen: 4 });
      post({ type: 'snapshotError', workerId: 0, activityId: 'a1', error: 'tiles', gen: 5 });

      expect(rendered()).toEqual(['a1', 'a1', 'a1', 'a1', 'a1', 'a1']);
    });

    vaultIt('keeps the drape and the flat basemap apart while one is in flight', () => {
      pool().requestSnapshot(request('a1', true));
      pool().requestSnapshot(request('a1', false));

      expect(rendered()).toEqual(['a1', 'a1']);
    });
  });

  /**
   * Scenario: a worker's render times out or is paused, the pool has nothing else
   * to give it, and the WebView posts its snapshot back a moment later.
   *
   * Expected behaviour: the late snapshot is discarded. The timeout or the pause
   * already dealt with that request, so counting it again puts `completed` past
   * `total`, the watchdog comes off while a card is still owed a render, and a
   * pool that then wedges fails nobody.
   *
   * The generation counter is what tells a stale render from a live one, and it
   * only moves when a new request is assigned. A worker abandoned with nothing
   * to take next keeps the timed-out request's generation, so its late snapshot
   * passes the guard.
   */

  describe('a snapshot that arrives after its render was abandoned', () => {
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    beforeEach(() => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('is not counted when a pause put its request back on the queue', async () => {
      watchFailures('a0');
      const tree = await render(<TerrainSnapshotWebView ref={ref} />);
      pool().requestSnapshot(request('a0'));
      post({ type: 'mapReady', workerId: 0 });

      await tree.rerender(<TerrainSnapshotWebView ref={ref} suspended />);
      post({ type: 'snapshot', workerId: 0, activityId: 'a0', base64: 'AAAA', gen: 1 });
      await act(() => goneHandlers.forEach((gone) => gone()));
      await tree.rerender(<TerrainSnapshotWebView ref={ref} />);

      // a0 is back on the queue and still owed a render, so a pool that never
      // comes back fails it rather than forgetting it.
      expect(savedIds()).toEqual([]);
      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);
      expect(watchdogFired()).toEqual(['1 failed']);
      expect(failures).toEqual(['a0']);
    });

    it('is not saved when the timeout already dealt with it', async () => {
      await render(<TerrainSnapshotWebView ref={ref} />);
      pool().requestSnapshot(request('a0'));
      post({ type: 'mapReady', workerId: 0 });

      jest.advanceTimersByTime(SNAPSHOT_TIMEOUT_MS + 1);
      pool().requestSnapshot(request('a1'));

      // The timeout counted a0 and released the worker. Its render arriving now
      // must not count against the queue a1 is waiting in.
      post({ type: 'snapshot', workerId: 0, activityId: 'a0', base64: 'AAAA', gen: 1 });

      expect(savedIds()).toEqual([]);
    });

    it('still counts the render the worker is actually holding', async () => {
      await render(<TerrainSnapshotWebView ref={ref} />);
      pool().requestSnapshot(request('a0'));
      pool().requestSnapshot(request('a1'));
      post({ type: 'mapReady', workerId: 0 });

      post({ type: 'snapshot', workerId: 0, activityId: 'a0', base64: 'AAAA', gen: 1 });

      expect(savedIds()).toEqual(['a0']);
      expect(rendered()).toEqual(['a0', 'a1']);
    });

    it('does not let a paused error count a request that is queued again', async () => {
      watchFailures('a0');
      const tree = await render(<TerrainSnapshotWebView ref={ref} />);
      pool().requestSnapshot(request('a0'));
      post({ type: 'mapReady', workerId: 0 });

      await tree.rerender(<TerrainSnapshotWebView ref={ref} suspended />);
      post({ type: 'snapshotError', workerId: 0, activityId: 'a0', error: 'boom' });
      await act(() => goneHandlers.forEach((gone) => gone()));
      await tree.rerender(<TerrainSnapshotWebView ref={ref} />);
      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);

      expect(watchdogFired()).toEqual(['1 failed']);
      expect(failures).toEqual(['a0']);
    });
  });

  /**
   * Scenario: the feed keeps mounting cards, so the snapshot queue overflows and
   * drops its oldest request. The total counted that request anyway.
   *
   * Expected behaviour: a request the pool has thrown away is not counted, so
   * completed can still reach the total and the watchdog comes off once the
   * work is done, rather than firing over an empty queue.
   */

  describe('the snapshot pool counts only what can still complete', () => {
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    /** Queue `count` requests with no worker ready, so nothing is pulled. */
    const queue = (count: number) => {
      for (let i = 0; i < count; i += 1) pool().requestSnapshot(request(`a${i}`));
    };

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      await render(<TerrainSnapshotWebView ref={ref} />);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    vaultIt('holds every request while the queue has room for them all', () => {
      queue(MAX_QUEUE_SIZE);

      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);

      expect(watchdogFired()).toEqual([`${MAX_QUEUE_SIZE} failed`]);
    });

    it('holds no more than the cap once the queue overflows', () => {
      queue(MAX_QUEUE_SIZE + 1);

      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);

      expect(watchdogFired()).toEqual([`${MAX_QUEUE_SIZE} failed`]);
    });

    vaultIt('traces the card an overflow evicts, so an eviction is not read as a stall', () => {
      queue(MAX_QUEUE_SIZE + 1);

      expect(eventsOf('evict').map((e) => e.activityId)).toEqual(['a0']);
    });

    it('reaches done once everything the queue still holds has completed', () => {
      queue(MAX_QUEUE_SIZE + 1);
      // The oldest was dropped, so the survivors are a1..a30.
      for (let i = 1; i <= MAX_QUEUE_SIZE; i += 1) mockCached.add(`a${i}_light_false`);

      post({ type: 'mapReady', workerId: 0 });
      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);

      expect(watchdogFired()).toEqual([]);
    });

    vaultIt('keeps counting correctly across a second overflow', () => {
      queue(MAX_QUEUE_SIZE + 5);
      for (let i = 5; i < MAX_QUEUE_SIZE + 5; i += 1) mockCached.add(`a${i}_light_false`);

      post({ type: 'mapReady', workerId: 0 });
      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);

      expect(watchdogFired()).toEqual([]);
    });
  });

  /**
   * Scenario: the athlete comes back to the feed and a rebuilt worker never
   * posts `mapReady`, which is what happens when Android has reclaimed the
   * WebView process.
   *
   * Expected behaviour: the staleness watchdog fails the queue, so the cards
   * take the no-map mark. The suspend branch clears `mapReadyRef` on every
   * worker and `processNext` skips a worker that is not ready, so the resume
   * call could do nothing by construction; the watchdog was armed only on an
   * enqueue, and the one transition that most needed it never reached it.
   */

  describe('a resume where no worker ever becomes ready', () => {
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;
    let view: Awaited<ReturnType<typeof render>>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    const setSuspended = (suspended: boolean) =>
      view.rerender(<TerrainSnapshotWebView ref={ref} suspended={suspended} />);

    const workersReady = () => {
      post({ type: 'mapReady', workerId: 0 });
      post({ type: 'mapReady', workerId: 1 });
    };

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      view = await render(<TerrainSnapshotWebView ref={ref} suspended={false} />);
      workersReady();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('fails the queue within the staleness timeout rather than wedging', async () => {
      watchFailures('a1');
      pool().requestSnapshot(request('a1'));
      await setSuspended(true);
      // Android reclaims the page while the feed is away and it never answers.
      await act(() => goneHandlers.forEach((gone) => gone()));
      await setSuspended(false);

      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);

      expect(watchdogFired()).toEqual(['1 failed']);
      expect(failures).toEqual(['a1']);
    });

    it('leaves the queue alone while the watchdog is still waiting', async () => {
      watchFailures('a1');
      pool().requestSnapshot(request('a1'));
      await setSuspended(true);
      await act(() => goneHandlers.forEach((gone) => gone()));
      await setSuspended(false);

      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS - 1);

      expect(watchdogFired()).toEqual([]);
      expect(failures).toEqual([]);
    });

    it('runs the work instead of failing it when a worker does come back', async () => {
      pool().requestSnapshot(request('a1'));
      injected.length = 0;
      await setSuspended(true);
      await act(() => goneHandlers.forEach((gone) => gone()));
      await setSuspended(false);

      workersReady();

      expect(rendered()).toEqual(['a1']);
    });

    vaultIt('arms nothing on a resume with an empty queue', async () => {
      await setSuspended(true);
      await setSuspended(false);

      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);

      expect(eventsOf('watchdogHeld')).toEqual([]);
      expect(watchdogFired()).toEqual([]);
    });
  });

  /**
   * Scenario: the athlete leaves the feed part way through a render, so the pool
   * is paused with its queue half done.
   *
   * Expected behaviour: the watchdog stops with the pool, because a pause is
   * neither progress nor failure. The queue itself is untouched, so resuming
   * arms the watchdog over the same work and finishes it.
   */

  describe('the snapshot pool watchdog across a suspend', () => {
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;
    let view: Awaited<ReturnType<typeof render>>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    const setSuspended = (suspended: boolean) =>
      view.rerender(<TerrainSnapshotWebView ref={ref} suspended={suspended} />);

    const workersReady = () => {
      post({ type: 'mapReady', workerId: 0 });
      post({ type: 'mapReady', workerId: 1 });
    };

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      view = await render(<TerrainSnapshotWebView ref={ref} suspended={false} />);
      workersReady();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    vaultIt('watches the queue while it is being worked', () => {
      pool().requestSnapshot(request('a1'));
      // A tile error just inside the render timeout, so the retry is still
      // rendering when the watchdog comes due.
      jest.advanceTimersByTime(SNAPSHOT_TIMEOUT_MS - 1000);
      for (const workerId of [0, 1]) {
        post({ type: 'snapshotError', workerId, activityId: 'a1', error: 'tiles' });
      }

      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS - SNAPSHOT_TIMEOUT_MS + 1001);

      expect(eventsOf('watchdogHeld').map((e) => e.detail)).toEqual([
        'a worker is still rendering',
      ]);
    });

    it('stops watching when the feed leaves part way through', async () => {
      watchFailures('a1', 'a2');
      pool().requestSnapshot(request('a1'));
      pool().requestSnapshot(request('a2'));

      await setSuspended(true);
      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS * 4);

      expect(eventsOf('suspend')).toHaveLength(1);
      expect(eventsOf('watchdogHeld')).toEqual([]);
      expect(watchdogFired()).toEqual([]);
      expect(failures).toEqual([]);
    });

    it('watches the same work again when the feed comes back', async () => {
      pool().requestSnapshot(request('a1'));
      pool().requestSnapshot(request('a2'));
      await setSuspended(true);
      await act(() => goneHandlers.forEach((gone) => gone()));

      await setSuspended(false);
      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);

      expect(watchdogFired()).toEqual(['2 failed']);
    });

    vaultIt('keeps the queue, so the work still runs after the feed returns', async () => {
      pool().requestSnapshot(request('a1'));
      injected.length = 0;

      await setSuspended(true);
      await setSuspended(false);
      workersReady();

      expect(rendered()).toEqual(['a1']);
    });

    vaultIt('says nothing but the suspend when there is no queue at all', async () => {
      await setSuspended(true);
      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);

      expect(mockEvents.map((e) => e.kind)).toEqual(['suspend']);
    });
  });

  /**
   * Scenario: the feed keeps its two snapshot worker WebViews for the whole
   * session, including every minute the athlete spends on another tab. A frozen
   * screen stops React, not the GL context behind it.
   *
   * Expected behaviour: both workers stay mounted while the feed is offscreen,
   * so coming back boots nothing, and only their work pauses. The work in flight
   * when it paused is finished rather than lost.
   */

  describe('the snapshot pool follows the feed on and off screen', () => {
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;
    let view: Awaited<ReturnType<typeof render>>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    const setSuspended = (suspended: boolean) =>
      view.rerender(<TerrainSnapshotWebView ref={ref} suspended={suspended} />);

    const workersReady = () => {
      post({ type: 'mapReady', workerId: 0 });
      post({ type: 'mapReady', workerId: 1 });
    };

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      view = await render(<TerrainSnapshotWebView ref={ref} suspended={false} />);
      workersReady();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    vaultIt('holds two workers while the feed is on screen', () => {
      expect(mounted).toBe(2);
    });

    vaultIt('keeps both workers while the feed is offscreen', async () => {
      await setSuspended(true);

      expect(mounted).toBe(2);
    });

    it('mounts nothing new when the feed returns', async () => {
      await setSuspended(true);
      await setSuspended(false);

      expect(mountedEver).toBe(2);
    });

    it('renders nothing while suspended, and the request waits', async () => {
      await setSuspended(true);

      pool().requestSnapshot(request('a1'));

      expect(rendered()).toEqual([]);

      await setSuspended(false);

      expect(rendered()).toEqual(['a1']);
    });

    it('finishes the render that was in flight when the feed left', async () => {
      pool().requestSnapshot(request('a1'));
      expect(rendered()).toEqual(['a1']);

      await setSuspended(true);
      await setSuspended(false);

      expect(rendered()).toEqual(['a1', 'a1']);
    });

    it('does not fail the queue while it is suspended', async () => {
      pool().requestSnapshot(request('a1'));
      await setSuspended(true);

      jest.advanceTimersByTime(60_000);
      await setSuspended(false);

      expect(rendered()).toEqual(['a1', 'a1']);
    });
  });

  /**
   * Scenario: the athlete flings the feed past a few months of cards. Each card
   * that mounts asks for its preview, and a render is a WebView drawing a map
   * plus a base64 crossing and a file write, all competing with the scroll for
   * the same cores.
   *
   * Expected behaviour: while the feed holds the pool, no new render starts and
   * requests keep their place. A render already in flight finishes and is saved.
   * Releasing the hold starts what waited, a lost release lifts on its own, and a
   * long hold never fails the queue.
   */

  describe('the snapshot pool waits out a scroll', () => {
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      await render(<TerrainSnapshotWebView ref={ref} />);
      post({ type: 'mapReady', workerId: 0 });
      post({ type: 'mapReady', workerId: 1 });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('starts nothing while held, and starts the request on release', () => {
      pool().holdForScroll(true);
      pool().requestSnapshot(request('a1'));

      expect(rendered()).toEqual([]);

      pool().holdForScroll(false);

      expect(rendered()).toEqual(['a1']);
    });

    it('finishes the render in flight but assigns the next one only on release', async () => {
      pool().requestSnapshot(request('a1'));
      pool().requestSnapshot(request('a2'));
      pool().requestSnapshot(request('a3'));
      expect(rendered()).toEqual(['a1', 'a2']);

      pool().holdForScroll(true);
      await act(async () => {
        post({ type: 'snapshot', workerId: 0, activityId: 'a1', base64: 'AAAA', gen: 1 });
      });

      expect(savedIds()).toEqual(['a1']);
      expect(rendered()).toEqual(['a1', 'a2']);

      pool().holdForScroll(false);

      expect(rendered()).toEqual(['a1', 'a2', 'a3']);
    });

    it('lifts a hold nobody released', () => {
      pool().holdForScroll(true);
      pool().requestSnapshot(request('a1'));

      jest.advanceTimersByTime(MAX_SCROLL_HOLD_MS - 1);
      expect(rendered()).toEqual([]);

      jest.advanceTimersByTime(1);
      expect(rendered()).toEqual(['a1']);
    });

    it('does not fail the queue under a hold renewed past the watchdog', () => {
      watchFailures('a1');
      pool().holdForScroll(true);
      pool().requestSnapshot(request('a1'));

      for (let waited = 0; waited < STALENESS_TIMEOUT_MS * 2; waited += 1000) {
        jest.advanceTimersByTime(1000);
        pool().holdForScroll(true);
      }

      expect(watchdogFired()).toEqual([]);
      expect(failures).toEqual([]);

      pool().holdForScroll(false);

      expect(rendered()).toEqual(['a1']);
    });

    vaultIt('a release with no hold changes nothing', () => {
      pool().holdForScroll(false);
      pool().requestSnapshot(request('a1'));

      expect(rendered()).toEqual(['a1']);
    });
  });

  /**
   * Scenario: an athlete with terrain on, scrolling a feed on a connection that
   * cannot fetch terrain tiles. Every drape request runs out of retries.
   *
   * Expected behaviour: the card gets the flat basemap it could always have
   * drawn, saved as a stand-in so the fact it is not the render that was asked
   * for survives a restart. A flat render that fails has nowhere left to go and
   * is filed as a failure, as it is today.
   */

  describe('a drape that runs out falls back to the flat basemap', () => {
    const save = saveTerrainPreview as jest.Mock;

    // A pitched camera, since these are drapes.
    const request = (activityId: string, flat: boolean): SnapshotRequest => ({
      activityId,
      coordinates: [
        [8.7, 47.5],
        [8.72, 47.52],
      ],
      camera: { center: [8.71, 47.51], zoom: 12, pitch: 60, bearing: 0 },
      mapStyle: 'light',
      flat,
    });

    /** Already at the last rung, so one error exhausts it with no in-flight retry. */
    const exhausted = (activityId: string, flat: boolean): SnapshotRequest => ({
      ...request(activityId, flat),
      _retryAttempt: 1,
    });

    /** Whether the script handed to a worker draws flat or the drape. */
    const rendersFlat = (script: string) => /"isFlat":true/.test(script);

    beforeEach(() => {
      mockCacheById = true;
    });

    describe('the decision to fall back', () => {
      it('sends an exhausted drape to flat, once', () => {
        const fallback = fallbackRequest(request('a1', false));

        expect(fallback).toMatchObject({ activityId: 'a1', flat: true, standIn: true });
        expect(fallback?._retryAttempt).toBe(0);
      });

      it('keeps the existing stand-in when terrain fails', () => {
        expect(fallbackRequest(request('a1', false), true)).toBeNull();
      });

      it('has nowhere to send an exhausted flat render', () => {
        expect(fallbackRequest(request('a1', true))).toBeNull();
      });

      it('does not send a stand-in back round again', () => {
        const once = fallbackRequest(request('a1', false));

        expect(fallbackRequest(once as SnapshotRequest)).toBeNull();
      });

      it('keeps the camera and the track, so the flat render is of the same ride', () => {
        const original = request('a1', false);

        expect(fallbackRequest(original)).toMatchObject({
          coordinates: original.coordinates,
          camera: original.camera,
          mapStyle: original.mapStyle,
        });
      });
    });

    describe('the pool draws the flat basemap when the drape runs out', () => {
      let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;

      const pool = () => {
        if (!ref.current) throw new Error('the pool did not mount');
        return ref.current;
      };

      const failOnWorkerOne = (activityId: string, flat: boolean) => {
        pool().requestSnapshot(exhausted(activityId, flat));
        onMessage?.({
          nativeEvent: {
            data: JSON.stringify({
              type: 'snapshotError',
              workerId: 1,
              activityId,
              error: 'tiles',
            }),
          },
        });
      };

      beforeEach(async () => {
        jest.useFakeTimers();
        injected.length = 0;
        save.mockClear();
        mockCached.clear();
        ref = React.createRef<TerrainSnapshotWebViewRef>();
        await render(<TerrainSnapshotWebView ref={ref} />);
        onMessage?.({ nativeEvent: { data: JSON.stringify({ type: 'mapReady', workerId: 0 }) } });
        onMessage?.({ nativeEvent: { data: JSON.stringify({ type: 'mapReady', workerId: 1 }) } });
        // Hold worker 0, so the one under test is worker 1 throughout.
        pool().requestSnapshot(exhausted('held', true));
        injected.length = 0;
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      it('re-renders the same activity flat', () => {
        failOnWorkerOne('a1', false);
        jest.advanceTimersByTime(2000);

        const drawn = injected.filter((s) => s.includes('"activityId":"a1"'));
        expect(drawn.length).toBeGreaterThan(0);
        expect(rendersFlat(drawn[drawn.length - 1])).toBe(true);
      });

      it('leaves a failed flat render alone', () => {
        failOnWorkerOne('a2', true);
        jest.advanceTimersByTime(2000);

        // One script, the request itself. A flat render has no rung below it, so
        // nothing draws it a second time.
        expect(injected.filter((s) => s.includes('"activityId":"a2"'))).toHaveLength(1);
      });

      const landOnWorkerOne = async (activityId: string) => {
        onMessage?.({
          nativeEvent: {
            data: JSON.stringify({
              type: 'snapshot',
              workerId: 1,
              activityId,
              mapStyle: 'light',
              base64: 'bytes',
            }),
          },
        });
        await Promise.resolve();
        await Promise.resolve();
        jest.advanceTimersByTime(2000);
      };

      it('queues terrain once after a deliberate first paint is saved', async () => {
        const firstPaint = {
          ...request('progressive', true),
          standIn: true,
          firstPaint: true,
        };
        pool().requestSnapshot(firstPaint);
        injected.length = 0;
        mockCached.add('progressive');
        await landOnWorkerOne('progressive');

        const drapes = injected.filter((s) => s.includes('"activityId":"progressive"'));
        expect(drapes).toHaveLength(1);
        expect(rendersFlat(drapes[0])).toBe(false);
        expect(save).toHaveBeenCalledWith('progressive', 'light', true, 'bytes', {
          downgradedTo: 'flat',
        });
        injected.length = 0;
        await landOnWorkerOne('progressive');
        expect(injected.filter((s) => s.includes('"activityId":"progressive"'))).toHaveLength(0);
      });

      it('queues no terrain after a first paint whose card asks for the drape itself', async () => {
        pool().requestSnapshot({
          ...request('posing', true),
          standIn: true,
          firstPaint: true,
          awaitsPose: true,
        });
        injected.length = 0;
        mockCached.add('posing');
        await landOnWorkerOne('posing');

        expect(save).toHaveBeenCalledWith('posing', 'light', true, 'bytes', {
          downgradedTo: 'flat',
        });
        expect(injected.filter((s) => s.includes('"activityId":"posing"'))).toHaveLength(0);
      });

      it('saves no stand-in over a drape that landed before it', async () => {
        mockCacheById = false;
        pool().requestSnapshot({ ...request('late', true), standIn: true, awaitsPose: true });
        mockCached.add('late_light_true');
        await landOnWorkerOne('late');

        expect(save).not.toHaveBeenCalledWith('late', 'light', true, 'bytes', {
          downgradedTo: 'flat',
        });
      });

      it('keeps a failed drape for recovery without drawing its cached stand-in again', async () => {
        mockCached.add('cached');
        pool().requestSnapshot({ ...exhausted('cached', false), backgroundUpgrade: true });
        injected.length = 0;
        onMessage?.({
          nativeEvent: {
            data: JSON.stringify({
              type: 'snapshotError',
              workerId: 1,
              activityId: 'cached',
              error: 'tiles',
            }),
          },
        });
        jest.advanceTimersByTime(2000);
        expect(injected.filter((s) => s.includes('"activityId":"cached"'))).toHaveLength(0);

        pool().requestSnapshot(request('recovered', false));
        await landOnWorkerOne('recovered');
        const redrawn = injected.filter((s) => s.includes('"activityId":"cached"'));
        expect(redrawn).toHaveLength(1);
        expect(rendersFlat(redrawn[0])).toBe(false);
      });

      it('brings a stood-in card back when another drape renders', async () => {
        failOnWorkerOne('a4', false);
        jest.advanceTimersByTime(2000);
        await landOnWorkerOne('a4');
        injected.length = 0;

        // Another card's drape lands, which is the proof the host is answering.
        pool().requestSnapshot(request('a5', false));
        await landOnWorkerOne('a5');

        const redrawn = injected.filter((s) => s.includes('"activityId":"a4"'));
        expect(redrawn).toHaveLength(1);
        expect(rendersFlat(redrawn[0])).toBe(false);
      });

      it('does not bring it back when the render that landed was the stand-in itself', async () => {
        failOnWorkerOne('a6', false);
        jest.advanceTimersByTime(2000);
        injected.length = 0;

        await landOnWorkerOne('a6');

        expect(injected.filter((s) => s.includes('"activityId":"a6"'))).toHaveLength(0);
      });

      /** Drapes of `activityId` handed to a worker, from the first script on. */
      const drapesOf = (activityId: string) =>
        injected.filter((s) => s.includes(`"activityId":"${activityId}"`) && !rendersFlat(s))
          .length;

      /** `activityId` runs out on its drape and its flat stand-in lands. */
      const standIn = async (activityId: string) => {
        failOnWorkerOne(activityId, false);
        jest.advanceTimersByTime(2000);
        await landOnWorkerOne(activityId);
        mockCached.add(activityId);
      };

      /** Every drape render an upgrade makes: the render and its one in-flight retry. */
      const RENDERS_PER_ATTEMPT = 2;

      /** Another card's drape lands, then whatever it unlocked fails all the way down. */
      const unlockAndFail = async (drape: string, stoodIn: string) => {
        pool().requestSnapshot(request(drape, false));
        await landOnWorkerOne(drape);
        for (let i = 0; i < RENDERS_PER_ATTEMPT; i++) {
          onMessage?.({
            nativeEvent: {
              data: JSON.stringify({
                type: 'snapshotError',
                workerId: 1,
                activityId: stoodIn,
                error: 'tiles',
              }),
            },
          });
          jest.advanceTimersByTime(2000);
        }
      };

      it('spends no more than the upgrade cap on a card whose drape keeps failing', async () => {
        await standIn('down');
        injected.length = 0;

        for (let i = 0; i < MAX_UPGRADE_ATTEMPTS + 2; i++) await unlockAndFail(`ok${i}`, 'down');

        expect(drapesOf('down')).toBe(MAX_UPGRADE_ATTEMPTS * RENDERS_PER_ATTEMPT);
      });

      it('does not bring back a card that has spent its cap', async () => {
        await standIn('down');
        for (let i = 0; i < MAX_UPGRADE_ATTEMPTS; i++) await unlockAndFail(`ok${i}`, 'down');
        injected.length = 0;

        pool().requestSnapshot(request('late', false));
        await landOnWorkerOne('late');

        expect(drapesOf('down')).toBe(0);
      });

      it('does not queue an unlocked card a second time while its own upgrade waits', async () => {
        await standIn('down');
        pool().requestSnapshot(request('ok', false));
        pool().requestSnapshot(request('other', true));
        pool().requestSnapshot({ ...request('down', false), upgrade: true });
        injected.length = 0;

        await landOnWorkerOne('ok');
        await landOnWorkerOne('other');
        await landOnWorkerOne('down');

        expect(drapesOf('down')).toBe(1);
      });

      vaultIt(
        'does not queue an unlocked card a second time while its own upgrade renders',
        async () => {
          await standIn('down');
          pool().requestSnapshot(request('ok', false));
          pool().requestSnapshot({ ...request('down', false), upgrade: true });
          injected.length = 0;

          await landOnWorkerOne('ok');
          await landOnWorkerOne('down');

          expect(drapesOf('down')).toBe(1);
        }
      );

      it('saves the stand-in under the drape it was asked for', async () => {
        failOnWorkerOne('a3', false);
        jest.advanceTimersByTime(2000);

        onMessage?.({
          nativeEvent: {
            data: JSON.stringify({
              type: 'snapshot',
              workerId: 1,
              activityId: 'a3',
              mapStyle: 'light',
              base64: 'bytes',
            }),
          },
        });
        await Promise.resolve();

        expect(save).toHaveBeenCalledWith('a3', 'light', true, 'bytes', { downgradedTo: 'flat' });
      });
    });
  });

  /**
   * Scenario: the athlete holds one card and changes its map style or its 3D
   * mode. That is a direct instruction about the card they are looking at.
   *
   * Expected behaviour: the new render goes to the head of the queue rather than
   * behind every card the feed has mounted, and a full queue drops an ordinary
   * request instead of the one the athlete just asked for.
   */

  describe('an override jumps the snapshot queue', () => {
    const request = (activityId: string, over: Partial<SnapshotRequest> = {}): SnapshotRequest => ({
      activityId,
      coordinates: [
        [8.7, 47.5],
        [8.72, 47.52],
      ],
      camera: { center: [8.71, 47.51], zoom: 12, pitch: 0, bearing: 0 },
      mapStyle: 'light',
      flat: true,
      ...over,
    });

    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;
    let view: Awaited<ReturnType<typeof render>>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    const queue = (count: number) => {
      for (let i = 0; i < count; i += 1) pool().requestSnapshot(request(`a${i}`));
    };

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      view = await render(<TerrainSnapshotWebView ref={ref} />);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('does not queue a stand-in already cached under the drape key', () => {
      mockCached.add('chosen_light_true');
      pool().requestSnapshot(request('chosen', { standIn: true }));
      post({ type: 'mapReady', workerId: 0 });
      expect(injected.join('\n')).not.toContain('chosen');
    });

    vaultIt('drains a stand-in cached under the drape key while waiting', () => {
      pool().requestSnapshot(request('chosen', { standIn: true }));
      mockCached.add('chosen_light_true');
      post({ type: 'mapReady', workerId: 0 });
      expect(injected.join('\n')).not.toContain('chosen');
      // Drained counts as done, so the pool goes idle and the watchdog with it.
      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);
      expect(watchdogFired()).toEqual([]);
    });

    it('serves first paints before queued background terrain', () => {
      pool().requestSnapshot(request('terrain', { flat: false, backgroundUpgrade: true }));
      pool().requestSnapshot(request('visible'));
      post({ type: 'mapReady', workerId: 0 });
      expect(injected.join('\n')).toContain('"activityId":"visible"');
      expect(injected.join('\n')).not.toContain('"activityId":"terrain"');
    });

    vaultIt('serves an override before a first paint and a background upgrade', () => {
      pool().requestSnapshot(request('terrain', { flat: false, backgroundUpgrade: true }));
      pool().requestSnapshot(request('visible'));
      pool().requestSnapshot(request('chosen', { priority: true }));
      post({ type: 'mapReady', workerId: 0 });
      expect(injected.join('\n')).toContain('"activityId":"chosen"');
    });

    it('evicts background terrain before the oldest first paint', () => {
      queue(MAX_QUEUE_SIZE - 1);
      pool().requestSnapshot(request('terrain', { flat: false, backgroundUpgrade: true }));
      pool().requestSnapshot(request('visible'));
      post({ type: 'mapReady', workerId: 0 });
      expect(injected.join('\n')).toContain('"activityId":"a0"');
    });

    it('drops an incoming upgrade when the queue is full of first paints', () => {
      queue(MAX_QUEUE_SIZE);
      pool().requestSnapshot(request('terrain', { flat: false, backgroundUpgrade: true }));
      post({ type: 'mapReady', workerId: 0 });
      expect(injected.join('\n')).toContain('"activityId":"a0"');
    });

    it('renders the override first, ahead of everything already queued', () => {
      queue(5);
      pool().requestSnapshot(request('chosen', { priority: true }));

      post({ type: 'mapReady', workerId: 0 });

      expect(injected.join('\n')).toContain('chosen');
    });

    vaultIt('leaves an ordinary request where it was', () => {
      queue(5);
      pool().requestSnapshot(request('ordinary'));

      post({ type: 'mapReady', workerId: 0 });

      expect(injected.join('\n')).toContain('a0');
      expect(injected.join('\n')).not.toContain('ordinary');
    });

    it('drops an ordinary request when the queue is full, never the override', () => {
      queue(MAX_QUEUE_SIZE);
      pool().requestSnapshot(request('chosen', { priority: true }));

      post({ type: 'mapReady', workerId: 0 });

      expect(injected.join('\n')).toContain('chosen');
    });

    it('still counts the override in the total', async () => {
      queue(3);
      pool().requestSnapshot(request('chosen', { priority: true }));
      post({ type: 'mapReady', workerId: 0 });
      for (const id of ['chosen', 'a0', 'a1']) {
        post({ type: 'snapshot', workerId: 0, activityId: id, base64: 'AAAA' });
      }

      // Three of four done and a2 owed a render. A total that missed the
      // override reads three of three, and a pool that never comes back from
      // the pause would then leave a2 waiting for good.
      await view.rerender(<TerrainSnapshotWebView ref={ref} suspended />);
      await act(() => goneHandlers.forEach((gone) => gone()));
      await view.rerender(<TerrainSnapshotWebView ref={ref} />);
      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);

      expect(watchdogFired()).toEqual(['1 failed']);
    });
  });

  /**
   * Scenario: the preview pool stops moving on a release build, where every log
   * it carries has been stripped from the bundle.
   * Expected behaviour: the watchdog holding four times in a row is a wedged
   * queue rather than a busy one, and the trace comes out once through the only
   * console call a release build keeps.
   */

  describe('a wedged pool reports what it did', () => {
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;
    let reported: string[];
    let view: Awaited<ReturnType<typeof render>>;
    let consoleError: jest.SpyInstance;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    beforeEach(async () => {
      jest.useFakeTimers();
      reported = [];
      consoleError = jest.spyOn(console, 'error').mockImplementation((line: unknown) => {
        reported.push(String(line));
      });
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      view = await render(<TerrainSnapshotWebView ref={ref} />);
    });

    // Restores the one spy this block made, rather than every mock in the file,
    // which would also strip the shared terrain preview cache mock.
    afterEach(() => {
      jest.useRealTimers();
      consoleError.mockRestore();
    });

    /** Two throttles, so the backoff outlasts four watchdog holds. */
    const throttlePool = async () => {
      pool().requestSnapshot(request('a0'));
      pool().requestSnapshot(request('a1'));
      post({ type: 'mapReady', workerId: 0 });
      post({
        type: 'snapshotError',
        workerId: 0,
        activityId: 'a0',
        gen: 1,
        error: 'Tile errors: 2',
        tileErrors: 2,
        tileThrottles: 2,
      });
      await act(() => {
        jest.advanceTimersByTime(THROTTLE_BACKOFF_MS + 1000);
      });
      post({
        type: 'snapshotError',
        workerId: 0,
        activityId: 'a0',
        gen: 2,
        error: 'Tile errors: 2',
        tileErrors: 2,
        tileThrottles: 2,
      });
    };

    it('says nothing while the watchdog has only held once or twice', async () => {
      await throttlePool();

      await act(() => {
        jest.advanceTimersByTime(STALENESS_TIMEOUT_MS * 2 + 1000);
      });

      expect(reported).toEqual([]);
    });

    vaultIt('names the hold reason, the queue and what led there', async () => {
      await throttlePool();

      await act(() => {
        jest.advanceTimersByTime(STALENESS_TIMEOUT_MS * 4 + 1000);
      });

      expect(reported).toHaveLength(1);
      expect(reported[0]).toContain('[SnapshotQueue] stalled:');
      expect(reported[0]).toContain('waiting out a tile throttle');
      expect(reported[0]).toContain('enqueue a0');
      expect(reported[0]).toContain('start w0 a0');
    });

    it('reports a run of holds once, not every fifteen seconds after it', async () => {
      await throttlePool();

      await act(() => {
        jest.advanceTimersByTime(STALENESS_TIMEOUT_MS * 12 + 1000);
      });

      expect(reported).toHaveLength(1);
    });

    vaultIt('records the feed leaving and returning, and no return at mount', async () => {
      await act(async () => {
        await view.rerender(<TerrainSnapshotWebView ref={ref} suspended />);
      });
      await act(async () => {
        await view.rerender(<TerrainSnapshotWebView ref={ref} suspended={false} />);
      });
      await throttlePool();

      await act(() => {
        jest.advanceTimersByTime(STALENESS_TIMEOUT_MS * 4 + 1000);
      });

      expect(reported).toHaveLength(1);
      const kinds = reported[0]
        .split('\n')
        .slice(1)
        .map((line) => line.trim().split(' ')[1]);
      expect(kinds.filter((kind) => kind === 'suspend' || kind === 'resume')).toEqual([
        'suspend',
        'resume',
      ]);
    });
  });

  /**
   * Scenario: a tile server answers 429. Two of those reject the whole render,
   * and the pipeline's answer was to send the request straight back at the same
   * host, through two workers with a queue up to thirty deep.
   *
   * Expected behaviour: a throttle is an instruction to wait, so it stops the
   * whole pool rather than one request, and the athlete pulling to refresh
   * cannot defeat the wait. An ordinary tile error is not a throttle and leaves
   * the pool running.
   */

  describe('a throttled tile server stops the pool', () => {
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    /** One worker ready, one request rendering, then the error under test. */
    const failFirst = (over: Record<string, unknown>) => {
      pool().requestSnapshot(request('a0'));
      pool().requestSnapshot(request('a1'));
      post({ type: 'mapReady', workerId: 0 });
      injected.length = 0;
      post({
        type: 'snapshotError',
        workerId: 0,
        activityId: 'a0',
        gen: 1,
        error: 'Tile errors: 2',
        ...over,
      });
    };

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      await render(<TerrainSnapshotWebView ref={ref} />);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('renders nothing at all while the backoff runs', async () => {
      failFirst({ tileErrors: 2, tileThrottles: 2 });

      await act(() => {
        jest.advanceTimersByTime(THROTTLE_BACKOFF_MS - 1000);
      });

      expect(injected.join('\n')).not.toContain('a0');
      expect(injected.join('\n')).not.toContain('a1');
    });

    it('picks the queue back up once the backoff has run', async () => {
      failFirst({ tileErrors: 2, tileThrottles: 2 });

      await act(() => {
        jest.advanceTimersByTime(THROTTLE_BACKOFF_MS + 1000);
      });

      // The rejected render is the one at the head, so it goes first.
      expect(injected.join('\n')).toContain('a0');
    });

    it('leaves the pool running for a tile error that is not a throttle', async () => {
      failFirst({ tileErrors: 2, tileThrottles: 0 });

      await act(() => {
        jest.advanceTimersByTime(3000);
      });

      expect(injected.join('\n')).toContain('a0');
    });

    it('does not let a pull-to-refresh defeat the wait', async () => {
      failFirst({ tileErrors: 2, tileThrottles: 2 });

      await act(() => {
        jest.advanceTimersByTime(5000);
        pool().retryFailed();
        jest.advanceTimersByTime(1000);
      });

      expect(injected.join('\n')).not.toContain('a0');
      expect(injected.join('\n')).not.toContain('a1');
    });

    it('waits longer the second time the server says no', async () => {
      failFirst({ tileErrors: 2, tileThrottles: 2 });
      await act(() => {
        jest.advanceTimersByTime(THROTTLE_BACKOFF_MS + 1000);
      });
      post({
        type: 'snapshotError',
        workerId: 0,
        activityId: 'a0',
        gen: 2,
        error: 'Tile errors: 2',
        tileErrors: 2,
        tileThrottles: 2,
      });
      injected.length = 0;

      // The first wait would already be over by here. The second is twice it.
      await act(() => {
        jest.advanceTimersByTime(THROTTLE_BACKOFF_MS + 1000);
      });
      expect(injected).toEqual([]);

      await act(() => {
        jest.advanceTimersByTime(THROTTLE_BACKOFF_MS);
      });
      expect(injected.length).toBeGreaterThan(0);
    });

    it('goes back to the first wait once a render gets through', async () => {
      failFirst({ tileErrors: 2, tileThrottles: 2 });
      await act(() => {
        jest.advanceTimersByTime(THROTTLE_BACKOFF_MS + 1000);
      });
      post({ type: 'snapshot', workerId: 0, activityId: 'a0', base64: 'AAAA', gen: 2 });
      post({
        type: 'snapshotError',
        workerId: 0,
        activityId: 'a1',
        gen: 3,
        error: 'Tile errors: 2',
        tileErrors: 2,
        tileThrottles: 2,
      });
      injected.length = 0;

      await act(() => {
        jest.advanceTimersByTime(THROTTLE_BACKOFF_MS - 1000);
      });
      expect(injected).toEqual([]);

      await act(() => {
        jest.advanceTimersByTime(2000);
      });
      expect(injected.join('\n')).toContain('a1');
    });

    vaultIt('does not let the staleness watchdog fail the queue for waiting', async () => {
      // The watchdog gives up after 15 s of no progress, and the backoff is
      // longer than that on purpose. Waiting as instructed is not being stuck.
      failFirst({ tileErrors: 2, tileThrottles: 2 });

      await act(() => {
        jest.advanceTimersByTime(THROTTLE_BACKOFF_MS + 1000);
      });

      expect(injected.join('\n')).toContain('a0');
    });
  });

  /**
   * Scenario: a preview takes seconds on a real handset and nothing installed
   * can say where they went. The worker page's own log is `__DEV__`-gated, the
   * queue trace is written out only once the watchdog decides the queue is
   * wedged, and the debug APK is embedded with `--dev false`.
   *
   * Expected behaviour: the pool records each stage through `recordAppMetric`,
   * which survives a release build and is what the Developer Dashboard draws. A
   * completed request records one render; an abandoned one records none, or the
   * table's mean would carry renders that never happened.
   */

  describe('where a preview spends its seconds', () => {
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    /** How many of `name` the ring holds now. Absent reads as none. */
    function calls(name: string): number {
      return getFFIMetricsSummary()[name]?.calls ?? 0;
    }

    beforeEach(() => {
      jest.useFakeTimers();
      // The ring keeps the last 500 readings for the whole file, and every block
      // above records into it. A full ring evicts one reading for each one added,
      // so a count would stop moving. This block starts on an empty ring, as it
      // did in a file of its own.
      clearFFIMetrics();
      setAppMetricsEnabled(true);
      ref = React.createRef<TerrainSnapshotWebViewRef>();
    });

    afterEach(() => jest.useRealTimers());

    vaultIt.each(['snapshot', 'snapshotError'])(
      'records per-source tile counts from a %s message',
      async (type) => {
        const before = calls('snapshot.tiles.satellite');
        await render(<TerrainSnapshotWebView ref={ref} />);
        post({ type: 'mapReady', workerId: 0 });
        pool().requestSnapshot(request('tiles'));
        post({
          type,
          workerId: 0,
          activityId: 'tiles',
          base64: 'AAAA',
          gen: 1,
          tileStats: {
            'satellite-eox': { loaded: 8, total: 10 },
            'satellite-swisstopo-9': { loaded: 5, total: 7 },
            terrain: { loaded: 2, total: 2 },
          },
        });
        expect(calls('snapshot.tiles.satellite')).toBe(before + 1);
        expect(getFFIMetricsSummary()['snapshot.tiles.satellite'].maxMs).toBe(13);
        expect(getFFIMetricsSummary()['snapshot.tiles.terrain'].maxMs).toBe(2);
        expect(getFFIMetricsSummary()['snapshot.tiles.satellite-eox']).toBeUndefined();
        // A duplicate or stale message cannot count a second render.
        post({
          type,
          workerId: 0,
          activityId: 'tiles',
          base64: 'AAAA',
          gen: 1,
          tileStats: { terrain: { loaded: 99 } },
        });
        expect(calls('snapshot.tiles.satellite')).toBe(before + 1);
        expect(getFFIMetricsSummary()['snapshot.tiles.terrain'].maxMs).toBe(2);
      }
    );

    vaultIt('records no tile reading when the message carries none', async () => {
      const before = calls('snapshot.tiles.terrain');
      await render(<TerrainSnapshotWebView ref={ref} />);
      post({ type: 'mapReady', workerId: 0 });
      pool().requestSnapshot(request('no-counts'));
      post({ type: 'snapshot', workerId: 0, activityId: 'no-counts', base64: 'AAAA', gen: 1 });
      expect(calls('snapshot.tiles.terrain')).toBe(before);
    });

    vaultIt('times a worker booting, from its mount to mapReady', async () => {
      const before = calls('snapshot.boot');
      await render(<TerrainSnapshotWebView ref={ref} />);

      post({ type: 'mapReady', workerId: 0 });

      expect(calls('snapshot.boot')).toBe(before + 1);
    });

    vaultIt('times the wait and the render of a request that completes', async () => {
      const beforeWait = calls('snapshot.wait');
      const beforeRender = calls('snapshot.render.flat');
      await render(<TerrainSnapshotWebView ref={ref} />);
      post({ type: 'mapReady', workerId: 0 });

      pool().requestSnapshot(request('a0'));
      post({ type: 'snapshot', workerId: 0, activityId: 'a0', base64: 'AAAA', gen: 1 });

      expect(calls('snapshot.wait')).toBe(beforeWait + 1);
      expect(calls('snapshot.render.flat')).toBe(beforeRender + 1);
    });

    vaultIt('files a drape apart from a flat render', async () => {
      const before = calls('snapshot.render.drape');
      await render(<TerrainSnapshotWebView ref={ref} />);
      post({ type: 'mapReady', workerId: 0 });

      pool().requestSnapshot(request('a0', false));
      post({ type: 'snapshot', workerId: 0, activityId: 'a0', base64: 'AAAA', gen: 1 });

      expect(calls('snapshot.render.drape')).toBe(before + 1);
    });

    vaultIt('times nothing for a render the timeout abandoned', async () => {
      await render(<TerrainSnapshotWebView ref={ref} />);
      post({ type: 'mapReady', workerId: 0 });
      pool().requestSnapshot(request('a0'));

      jest.advanceTimersByTime(SNAPSHOT_TIMEOUT_MS + 1);
      const after = calls('snapshot.render.flat');
      // The late arrival is discarded by the generation guard, so it must not
      // land a reading either: a render that was never captured has no duration.
      post({ type: 'snapshot', workerId: 0, activityId: 'a0', base64: 'AAAA', gen: 1 });

      expect(calls('snapshot.render.flat')).toBe(after);
    });

    vaultIt('records the page elapsed under the path it took', async () => {
      const before = calls('snapshot.page.fast.drape');
      const beforeStandIn = calls('snapshot.page.fast.standIn');
      await render(<TerrainSnapshotWebView ref={ref} />);
      post({ type: 'mapReady', workerId: 0 });

      pool().requestSnapshot(request('a0', false));
      post({
        type: 'snapshot',
        workerId: 0,
        activityId: 'a0',
        base64: 'AAAA',
        gen: 1,
        fastPath: true,
        elapsed: 120,
      });

      expect(calls('snapshot.page.fast.drape')).toBe(before + 1);
      expect(calls('snapshot.page.fast.standIn')).toBe(beforeStandIn);
    });

    vaultIt('files a first-paint stand-in apart from the drape it precedes', async () => {
      const before = calls('snapshot.page.setStyle.standIn');
      const beforeDrape = calls('snapshot.page.setStyle.drape');
      await render(<TerrainSnapshotWebView ref={ref} />);
      post({ type: 'mapReady', workerId: 0 });

      pool().requestSnapshot({ ...request('a0', true), standIn: true, firstPaint: true });
      post({
        type: 'snapshot',
        workerId: 0,
        activityId: 'a0',
        base64: 'AAAA',
        gen: 1,
        fastPath: false,
        elapsed: 900,
      });

      expect(calls('snapshot.page.setStyle.standIn')).toBe(before + 1);
      expect(calls('snapshot.page.setStyle.drape')).toBe(beforeDrape);
    });

    vaultIt('records the stages the page stamped inside that elapsed', async () => {
      const before = ['style', 'settle', 'probe', 'encode'].map((p) =>
        calls(`snapshot.phase.${p}`)
      );
      await render(<TerrainSnapshotWebView ref={ref} />);
      post({ type: 'mapReady', workerId: 0 });

      pool().requestSnapshot(request('a0'));
      post({
        type: 'snapshot',
        workerId: 0,
        activityId: 'a0',
        base64: 'AAAA',
        gen: 1,
        elapsed: 3_540,
        phases: { style: 40, settle: 3_200, probe: 180, encode: 120 },
      });

      expect(
        ['style', 'settle', 'probe', 'encode'].map((p) => calls(`snapshot.phase.${p}`))
      ).toEqual(before.map((n) => n + 1));
    });

    vaultIt('records no stage for a render the timeout abandoned', async () => {
      await render(<TerrainSnapshotWebView ref={ref} />);
      post({ type: 'mapReady', workerId: 0 });
      pool().requestSnapshot(request('a0'));

      jest.advanceTimersByTime(SNAPSHOT_TIMEOUT_MS + 1);
      const after = calls('snapshot.phase.settle');
      post({
        type: 'snapshot',
        workerId: 0,
        activityId: 'a0',
        base64: 'AAAA',
        gen: 1,
        phases: { style: 40, settle: 3_200 },
      });

      expect(calls('snapshot.phase.settle')).toBe(after);
    });
  });

  /**
   * Scenario: in `smart` 3D mode the feed mixes flat and drape cards by whether
   * the ride has terrain worth draping. The pool handed each request to
   * whichever worker was free first, so a feed of ride, run, ride, run gave each
   * worker flat, drape, flat, drape and every render rebuilt the whole style
   * rather than jumping the camera over the one already mounted.
   *
   * Expected behaviour: the pool sends a render to a free worker that already
   * holds its style and mode, and sends it to any free worker when none does.
   */

  describe('which worker a render goes to', () => {
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    /** Which worker was handed `activityId`, or -1. */
    function tookIt(activityId: string): number {
      return injectedByWorker.findIndex((list) => list.includes(activityId));
    }

    /** Give worker 0 a flat render and worker 1 a drape, then free both. */
    function settleWorkers() {
      pool().requestSnapshot(request('flat-seed', true));
      post({ type: 'mapReady', workerId: 0 });
      pool().requestSnapshot(request('drape-seed', false));
      post({ type: 'mapReady', workerId: 1 });
      post({ type: 'snapshot', workerId: 0, activityId: 'flat-seed', base64: 'AAAA', gen: 1 });
      post({ type: 'snapshot', workerId: 1, activityId: 'drape-seed', base64: 'AAAA', gen: 1 });
    }

    beforeEach(() => {
      jest.useFakeTimers();
      mountIndex = 0;
      injectedByWorker[0] = [];
      injectedByWorker[1] = [];
      ref = React.createRef<TerrainSnapshotWebViewRef>();
    });

    afterEach(() => jest.useRealTimers());

    vaultIt('sends a flat render to the worker that last drew flat', async () => {
      await render(<TerrainSnapshotWebView ref={ref} />);
      settleWorkers();
      expect(tookIt('flat-seed')).toBe(0);
      expect(tookIt('drape-seed')).toBe(1);

      pool().requestSnapshot(request('a-flat', true));

      expect(tookIt('a-flat')).toBe(0);
    });

    vaultIt('sends a drape to the worker that last drew a drape', async () => {
      await render(<TerrainSnapshotWebView ref={ref} />);
      settleWorkers();

      pool().requestSnapshot(request('a-drape', false));

      expect(tookIt('a-drape')).toBe(1);
    });

    it('sends it out anyway when the matching worker is busy', async () => {
      await render(<TerrainSnapshotWebView ref={ref} />);
      settleWorkers();

      // Worker 0 takes a flat render and is now busy.
      pool().requestSnapshot(request('holds-0', true));
      expect(tookIt('holds-0')).toBe(0);

      // A second flat render has no matching worker free. It must not wait.
      pool().requestSnapshot(request('a-flat-2', true));

      expect(tookIt('a-flat-2')).toBe(1);
    });
  });

  /**
   * Scenario: the preview pool holds a failed render back to let the tile host
   * recover, while the feed keeps mounting cards and the screen can go away
   * underneath it.
   * Expected behaviour: the wait is a property of the request, so nothing that
   * runs the pool early can start it; a failed stand-in is judged against the
   * drape slot it is saved under; and once the pool is gone none of its timers
   * can fail a card.
   */

  describe('the pool timers', () => {
    const request = (activityId: string, over: Partial<SnapshotRequest> = {}): SnapshotRequest => ({
      activityId,
      coordinates: [
        [8.7, 47.5],
        [8.72, 47.52],
      ],
      camera: { center: [8.71, 47.51], zoom: 12, pitch: 0, bearing: 0 },
      mapStyle: 'light',
      flat: true,
      ...over,
    });

    const rendersOf = (activityId: string) => rendered().filter((id) => id === activityId).length;

    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;
    let view: Awaited<ReturnType<typeof render>>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      view = await render(<TerrainSnapshotWebView ref={ref} />);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    describe('a retried render waits out its delay', () => {
      /** a0 fails on worker 0 with an ordinary tile error, worker 1 idle. */
      const failOnce = () => {
        post({ type: 'mapReady', workerId: 0 });
        pool().requestSnapshot(request('a0'));
        post({ type: 'mapReady', workerId: 1 });
        post({ type: 'snapshotError', workerId: 0, activityId: 'a0', gen: 1, error: 'tiles' });
      };

      vaultIt('is not started by a card mounting during the delay', () => {
        failOnce();
        jest.advanceTimersByTime(RETRY_DELAY_MS / 2);

        pool().requestSnapshot(request('a1'));

        expect(rendered()).toEqual(['a0', 'a1']);
      });

      vaultIt('is not started by another render finishing during the delay', () => {
        post({ type: 'mapReady', workerId: 0 });
        post({ type: 'mapReady', workerId: 1 });
        pool().requestSnapshot(request('a0'));
        pool().requestSnapshot(request('a1'));
        const a0Worker = 0;
        post({
          type: 'snapshotError',
          workerId: a0Worker,
          activityId: 'a0',
          gen: 1,
          error: 'tiles',
        });
        jest.advanceTimersByTime(RETRY_DELAY_MS / 2);

        post({ type: 'snapshot', workerId: 1, activityId: 'a1', base64: 'AAAA', gen: 1 });

        expect(rendersOf('a0')).toBe(1);
      });

      it('starts on its own once the delay has run', () => {
        failOnce();
        pool().requestSnapshot(request('a1'));

        jest.advanceTimersByTime(RETRY_DELAY_MS - 1);
        expect(rendersOf('a0')).toBe(1);

        jest.advanceTimersByTime(1);
        expect(rendersOf('a0')).toBe(2);
      });

      vaultIt('holds the flat fallback of an exhausted drape the same way', () => {
        post({ type: 'mapReady', workerId: 0 });
        pool().requestSnapshot(request('d0', { flat: false, _retryAttempt: 1 }));
        post({ type: 'mapReady', workerId: 1 });
        post({ type: 'snapshotError', workerId: 0, activityId: 'd0', gen: 1, error: 'tiles' });

        pool().requestSnapshot(request('a1'));
        expect(rendersOf('d0')).toBe(1);

        jest.advanceTimersByTime(RETRY_DELAY_MS);
        expect(rendersOf('d0')).toBe(2);
        expect(injected[injected.length - 1]).toMatch(/"isFlat":true/);
      });

      vaultIt('starts two retries in the order their delays run out', () => {
        post({ type: 'mapReady', workerId: 0 });
        post({ type: 'mapReady', workerId: 1 });
        pool().requestSnapshot(request('a0'));
        pool().requestSnapshot(request('a1'));
        post({ type: 'snapshotError', workerId: 0, activityId: 'a0', gen: 1, error: 'tiles' });
        jest.advanceTimersByTime(RETRY_DELAY_MS / 2);
        post({ type: 'snapshotError', workerId: 1, activityId: 'a1', gen: 1, error: 'tiles' });

        jest.advanceTimersByTime(RETRY_DELAY_MS / 2);
        expect(rendered()).toEqual(['a0', 'a1', 'a0']);

        jest.advanceTimersByTime(RETRY_DELAY_MS / 2);
        expect(rendered()).toEqual(['a0', 'a1', 'a0', 'a1']);
      });
    });

    describe('a failed stand-in is judged against the drape slot', () => {
      const standIn = () => request('s0', { standIn: true, _retryAttempt: 1 });

      it('is retried by the idle drain although a plain flat is cached', () => {
        mockCached.add('s0_light_false');
        post({ type: 'mapReady', workerId: 0 });
        pool().requestSnapshot(standIn());

        post({ type: 'snapshotError', workerId: 0, activityId: 's0', gen: 1, error: 'tiles' });

        expect(rendersOf('s0')).toBe(2);
      });

      vaultIt('is retried by a pull to refresh although a plain flat is cached', () => {
        mockCached.add('s0_light_false');
        post({ type: 'mapReady', workerId: 0 });
        post({ type: 'mapReady', workerId: 1 });
        // Worker 0 stays busy, so the idle drain never runs and only the pull can.
        pool().requestSnapshot(request('held', { _retryAttempt: 1 }));
        pool().requestSnapshot(standIn());
        post({ type: 'snapshotError', workerId: 1, activityId: 's0', gen: 1, error: 'tiles' });
        expect(rendersOf('s0')).toBe(1);

        pool().retryFailed();

        expect(rendersOf('s0')).toBe(2);
      });

      it('is left alone by a pull to refresh once its stand-in is saved', () => {
        post({ type: 'mapReady', workerId: 0 });
        post({ type: 'mapReady', workerId: 1 });
        pool().requestSnapshot(request('held', { _retryAttempt: 1 }));
        pool().requestSnapshot(standIn());
        post({ type: 'snapshotError', workerId: 1, activityId: 's0', gen: 1, error: 'tiles' });
        mockCached.add('s0_light_true');
        mockDowngraded.add('s0_light_true');

        pool().retryFailed();

        expect(rendersOf('s0')).toBe(1);
      });
    });

    describe('an unmounted pool fails no card', () => {
      it('lets no throttle timer render or fail anything after unmount', async () => {
        watchFailures('a0', 'a1');
        post({ type: 'mapReady', workerId: 0 });
        pool().requestSnapshot(request('a0'));
        pool().requestSnapshot(request('a1'));
        post({
          type: 'snapshotError',
          workerId: 0,
          activityId: 'a0',
          gen: 1,
          error: 'Tile errors: 2',
          tileErrors: 2,
          tileThrottles: 2,
        });
        const before = rendered().length;

        await view.unmount();
        jest.advanceTimersByTime(THROTTLE_BACKOFF_MS + SNAPSHOT_TIMEOUT_MS + STALENESS_TIMEOUT_MS);

        expect(rendered().length).toBe(before);
        expect(failures).toEqual([]);
      });

      vaultIt('lets no retry timer render or fail anything after unmount', async () => {
        watchFailures('a0');
        post({ type: 'mapReady', workerId: 0 });
        pool().requestSnapshot(request('a0'));
        post({ type: 'snapshotError', workerId: 0, activityId: 'a0', gen: 1, error: 'tiles' });

        await view.unmount();
        jest.advanceTimersByTime(RETRY_DELAY_MS + SNAPSHOT_TIMEOUT_MS + STALENESS_TIMEOUT_MS);

        expect(rendersOf('a0')).toBe(1);
        expect(failures).toEqual([]);
      });

      vaultIt('lets no queued request fail after unmount', async () => {
        watchFailures('a0');
        pool().requestSnapshot(request('a0'));

        await view.unmount();
        jest.advanceTimersByTime(STALENESS_TIMEOUT_MS * 2);

        expect(failures).toEqual([]);
      });
    });
  });

  /**
   * Scenario: the feed scrolls, the pool draws a burst of previews, and then
   * nothing more is asked of it. Each worker map holds the GPU state of every
   * style it drew for as long as it lives, and the pool lives as long as the
   * feed, so that memory stayed held through the rest of the session.
   *
   * Expected behaviour: once the pool has been idle for a while, every worker
   * that drew since its map was last built gets a fresh map. A worker that drew
   * nothing is left alone, work arriving first puts the recycle off, and a
   * recycled worker takes no render until its new map reports ready.
   */

  describe('a pool that goes quiet', () => {
    const RECYCLE_IDLE_MS = 10000;
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    const land = async (workerId: number, activityId: string, gen = 1) => {
      post({ type: 'snapshot', workerId, activityId, mapStyle: 'light', base64: 'AAAA', gen });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
    };

    const recycles = (workerId: number) =>
      injectedByWorker[workerId].filter((entry) => entry === 'recycle').length;

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      await render(<TerrainSnapshotWebView ref={ref} />);
      post({ type: 'mapReady', workerId: 0 });
      post({ type: 'mapReady', workerId: 1 });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    vaultIt('rebuilds the map of a worker that drew, once idle', async () => {
      pool().requestSnapshot(request('a0'));
      await land(0, 'a0');

      jest.advanceTimersByTime(RECYCLE_IDLE_MS - 1);
      expect(recycles(0)).toBe(0);

      jest.advanceTimersByTime(1);
      expect(recycles(0)).toBe(1);
      expect(recycles(1)).toBe(0);
    });

    vaultIt('does not rebuild a map that has drawn nothing since', async () => {
      pool().requestSnapshot(request('a0'));
      await land(0, 'a0');
      jest.advanceTimersByTime(RECYCLE_IDLE_MS);
      post({ type: 'mapReady', workerId: 0 });

      jest.advanceTimersByTime(RECYCLE_IDLE_MS * 3);

      expect(recycles(0)).toBe(1);
    });

    vaultIt('puts the rebuild off while work keeps arriving', async () => {
      pool().requestSnapshot(request('a0'));
      await land(0, 'a0');
      jest.advanceTimersByTime(RECYCLE_IDLE_MS / 2);
      pool().requestSnapshot(request('a1'));
      // Past the countdown a0 started, short of a1's render timeout.
      jest.advanceTimersByTime(SNAPSHOT_TIMEOUT_MS - 1);

      expect(recycles(0) + recycles(1)).toBe(0);

      // The worker that holds the light style takes the light render.
      expect(injectedByWorker[0]).toEqual(['a0', 'a1']);
      await land(0, 'a1', 2);
      jest.advanceTimersByTime(RECYCLE_IDLE_MS);

      expect(recycles(0)).toBe(1);
      expect(recycles(1)).toBe(0);
    });

    it('gives a rebuilt worker no render until its new map is ready', async () => {
      pool().requestSnapshot(request('a0'));
      pool().requestSnapshot(request('a1'));
      await land(0, 'a0');
      await land(1, 'a1');
      jest.advanceTimersByTime(RECYCLE_IDLE_MS);
      expect(recycles(0) + recycles(1)).toBe(2);

      pool().requestSnapshot(request('a2'));
      expect(rendered()).not.toContain('a2');

      post({ type: 'mapReady', workerId: 1 });
      expect(injectedByWorker[1][injectedByWorker[1].length - 1]).toBe('a2');
    });

    it('counts down to a rebuild after a worker is lost mid-render and its request is redone', async () => {
      pool().requestSnapshot(request('a0'));
      await land(0, 'a0');
      pool().requestSnapshot(request('a1'));
      await act(() => goneHandlers[0]());
      post({ type: 'mapReady', workerId: 0 });
      await land(0, 'a1', 3);

      jest.advanceTimersByTime(RECYCLE_IDLE_MS - 1);
      expect(recycles(0) + recycles(1)).toBe(0);
      jest.advanceTimersByTime(1);

      expect(recycles(0) + recycles(1)).toBe(1);
    });

    it('counts down to a rebuild after a render fails and nothing else is asked', async () => {
      pool().requestSnapshot(request('a0'));
      await land(0, 'a0');
      pool().requestSnapshot(request('a1'));
      post({ type: 'snapshotError', workerId: 0, activityId: 'a1', error: 'tiles', gen: 2 });
      await act(async () => {
        await Promise.resolve();
      });

      await act(() => jest.advanceTimersByTime(RECYCLE_IDLE_MS * 20));

      expect(recycles(0) + recycles(1)).toBeGreaterThanOrEqual(1);
    });
  });

  /**
   * Scenario: the athlete leaves the feed just after a burst of previews lands.
   * The idle countdown was armed by the last render, and a map rebuilt while the
   * feed is away never reports ready, so on coming back every card waits on two
   * workers that will never take work, and the watchdog fails them all.
   *
   * Expected behaviour: nothing is rebuilt while the feed is away, the countdown
   * starts again when it returns, and a rebuilt map that never reports ready is
   * restarted rather than left holding its worker.
   */

  describe('a pool that goes quiet while the feed is away', () => {
    const RECYCLE_IDLE_MS = 10000;
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;
    let view: Awaited<ReturnType<typeof render>>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    const setSuspended = (suspended: boolean) =>
      view.rerender(<TerrainSnapshotWebView ref={ref} suspended={suspended} />);

    const land = async (workerId: number, activityId: string, gen = 1) => {
      post({ type: 'snapshot', workerId, activityId, mapStyle: 'light', base64: 'AAAA', gen });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
    };

    const recycles = () => injectedByWorker.flat().filter((entry) => entry === 'recycle').length;
    /** Gives each worker a render, so both maps have something to rebuild. */
    const drawOnBoth = () => {
      pool().requestSnapshot(request('a0'));
      pool().requestSnapshot(request('a1'));
    };
    const landBoth = async () => {
      await land(0, 'a0');
      await land(1, 'a1');
    };
    /** Renderer restarts, whichever way this platform brings a page back. */
    const restarts = () => reloads + mountedEver - 2;

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      view = await render(<TerrainSnapshotWebView ref={ref} suspended={false} />);
      post({ type: 'mapReady', workerId: 0 });
      post({ type: 'mapReady', workerId: 1 });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('rebuilds nothing while the feed is away, and renders on return', async () => {
      watchFailures('b1');
      pool().requestSnapshot(request('a0'));
      await land(0, 'a0');

      await setSuspended(true);
      jest.advanceTimersByTime(RECYCLE_IDLE_MS * 3);
      expect(recycles()).toBe(0);

      await setSuspended(false);
      pool().requestSnapshot(request('b1'));
      expect(rendered()).toEqual(['a0', 'b1']);
      await land(0, 'b1', 2);

      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);
      expect(watchdogFired()).toEqual([]);
      expect(failures).toEqual([]);
    });

    vaultIt('starts the idle countdown again when the feed returns', async () => {
      pool().requestSnapshot(request('a0'));
      await land(0, 'a0');
      jest.advanceTimersByTime(RECYCLE_IDLE_MS / 2);
      await setSuspended(true);
      await setSuspended(false);

      jest.advanceTimersByTime(RECYCLE_IDLE_MS - 1);
      expect(recycles()).toBe(0);
      jest.advanceTimersByTime(1);
      expect(recycles()).toBe(1);
    });

    it('restarts a rebuilt map that never reports ready, and renders on it', async () => {
      watchFailures('b1');
      drawOnBoth();
      await landBoth();
      jest.advanceTimersByTime(RECYCLE_IDLE_MS);
      expect(recycles()).toBe(2);

      pool().requestSnapshot(request('b1'));
      expect(rendered()).not.toContain('b1');
      expect(restarts()).toBe(0);

      await act(() => jest.advanceTimersByTime(STALENESS_TIMEOUT_MS - 1000));
      expect(restarts()).toBe(2);
      expect(eventsOf('workerGone').map((e) => e.workerId)).toEqual([0, 1]);

      post({ type: 'mapReady', workerId: 0 });
      expect(rendered()).toEqual(['a0', 'a1', 'b1']);
      await land(0, 'b1', 2);
      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);
      expect(watchdogFired()).toEqual([]);
      expect(failures).toEqual([]);
    });

    it('leaves a rebuilt map alone once it reports ready', async () => {
      pool().requestSnapshot(request('a0'));
      await land(0, 'a0');
      jest.advanceTimersByTime(RECYCLE_IDLE_MS);
      post({ type: 'mapReady', workerId: 0 });

      await act(() => jest.advanceTimersByTime(STALENESS_TIMEOUT_MS * 2));

      expect(restarts()).toBe(0);
      expect(eventsOf('workerGone')).toEqual([]);
    });

    vaultIt('restarts a map rebuilt just before the feed left once the feed returns', async () => {
      watchFailures('b1');
      drawOnBoth();
      await landBoth();
      jest.advanceTimersByTime(RECYCLE_IDLE_MS);
      await setSuspended(true);
      await act(() => jest.advanceTimersByTime(STALENESS_TIMEOUT_MS * 4));
      expect(restarts()).toBe(0);

      await setSuspended(false);
      pool().requestSnapshot(request('b1'));
      await act(() => jest.advanceTimersByTime(STALENESS_TIMEOUT_MS - 1000));
      expect(restarts()).toBe(2);

      post({ type: 'mapReady', workerId: 1 });
      expect(rendered()).toEqual(['a0', 'a1', 'b1']);
      await land(1, 'b1', 2);
      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);
      expect(watchdogFired()).toEqual([]);
      expect(failures).toEqual([]);
    });
  });

  /**
   * Scenario: a card asks the pool for its preview and the request leaves the
   * pool by some exit other than a picture: the save fails, a full queue drops
   * it, or the worker's page dies mid-render.
   * Expected behaviour: every exit ends in a picture or a failure event for the
   * card, so no card sits on the spinner with nothing left that will move it.
   */

  describe('every request the pool accepts ends in a picture or a failure', () => {
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    const workerReady = (workerId: number) => post({ type: 'mapReady', workerId });

    const land = async (activityId: string, gen = 1) => {
      post({ type: 'snapshot', workerId: 0, activityId, mapStyle: 'light', base64: 'AAAA', gen });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
    };

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      await render(<TerrainSnapshotWebView ref={ref} />);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('fails the card whose captured picture could not be saved', async () => {
      watchFailures('full-disk');
      (saveTerrainPreview as jest.Mock).mockRejectedValueOnce(new Error('no space'));
      workerReady(0);
      pool().requestSnapshot(request('full-disk'));

      await land('full-disk');

      expect(failures).toEqual(['full-disk']);
    });

    it('draws a card again once the queue is idle after its save failed', async () => {
      (saveTerrainPreview as jest.Mock).mockRejectedValueOnce(new Error('no space'));
      workerReady(0);
      pool().requestSnapshot(request('full-disk'));

      await land('full-disk');

      expect(rendered()).toEqual(['full-disk', 'full-disk']);
    });

    it('fails the card a full queue drops', () => {
      watchFailures('a0');
      for (let i = 0; i <= MAX_QUEUE_SIZE; i += 1) pool().requestSnapshot(request(`a${i}`));

      expect(eventsOf('evict').map((e) => e.activityId)).toEqual(['a0']);
      expect(failures).toEqual(['a0']);
    });

    it('says nothing to a card whose dropped request only upgraded its stand-in', () => {
      watchFailures('terrain');
      pool().requestSnapshot({ ...request('terrain', false), backgroundUpgrade: true });
      for (let i = 0; i < MAX_QUEUE_SIZE; i += 1) pool().requestSnapshot(request(`a${i}`));

      expect(eventsOf('evict').map((e) => e.activityId)).toContain('terrain');
      expect(failures).toEqual([]);
    });

    it('fails the card whose worker page died mid-render and never came back', async () => {
      watchFailures('orphan');
      workerReady(0);
      pool().requestSnapshot(request('orphan'));
      expect(rendered()).toEqual(['orphan']);

      await act(() => goneHandlers[0]?.());
      jest.advanceTimersByTime(STALENESS_TIMEOUT_MS + 1);

      expect(failures).toEqual(['orphan']);
    });

    it('draws the card again when the dead worker page comes back', async () => {
      watchFailures('orphan');
      workerReady(0);
      pool().requestSnapshot(request('orphan'));

      await act(() => goneHandlers[0]?.());
      workerReady(0);

      expect(rendered()).toEqual(['orphan', 'orphan']);
      expect(failures).toEqual([]);
    });
  });

  /**
   * Scenario: a worker page keeps every style it is given for as long as it
   * lives, so a request need carry the basemap style only when the page does not
   * hold it. A page that dies, reloads or rebuilds its map comes back through
   * `mapReady`, and a page given a request for a style it lost says so.
   * Expected behaviour: each page is given a style with its first request for
   * it, and with the first request after any `mapReady` or a missing-style
   * error, and with no other.
   */

  describe('a worker page is given each style once', () => {
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    const registrations = (script: string) => script.match(/window\._styles\[/g)?.length ?? 0;
    const last = () => injected[injected.length - 1];

    const land = async (activityId: string, gen: number) => {
      post({ type: 'snapshot', workerId: 0, activityId, mapStyle: 'light', base64: 'AAAA', gen });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
    };

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      await render(<TerrainSnapshotWebView ref={ref} />);
      post({ type: 'mapReady', workerId: 0 });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    vaultIt('gives the style with the first request and only the request after it', async () => {
      pool().requestSnapshot(request('a0'));
      expect(registrations(last())).toBe(1);
      await land('a0', 1);

      pool().requestSnapshot(request('a1'));
      expect(rendered()).toEqual(['a0', 'a1']);
      expect(registrations(last())).toBe(0);
      expect(last().length).toBeLessThan(5000);
    });

    it('gives the style again, once, to a page that died and came back', async () => {
      pool().requestSnapshot(request('a0'));
      await land('a0', 1);

      await act(() => goneHandlers[0]?.());
      post({ type: 'mapReady', workerId: 0 });
      pool().requestSnapshot(request('a1'));
      expect(registrations(last())).toBe(1);
      await land('a1', 2);

      pool().requestSnapshot(request('a2'));
      expect(rendered()).toEqual(['a0', 'a1', 'a2']);
      expect(registrations(last())).toBe(0);
    });

    it('gives the style again to a map rebuilt in the same page', async () => {
      pool().requestSnapshot(request('a0'));
      await land('a0', 1);

      post({ type: 'mapReady', workerId: 0 });
      pool().requestSnapshot(request('a1'));

      expect(registrations(last())).toBe(1);
    });

    it('gives the style again with the retry of a request the page had no style for', () => {
      pool().requestSnapshot(request('a0'));
      jest.advanceTimersByTime(0);
      post({
        type: 'snapshotError',
        workerId: 0,
        activityId: 'a0',
        gen: 1,
        error: 'style not held',
        styleMissing: true,
      });
      jest.advanceTimersByTime(RETRY_DELAY_MS);

      expect(rendered()).toEqual(['a0', 'a0']);
      expect(registrations(last())).toBe(1);
    });
  });

  /**
   * Scenario: a card asks again for a render it already has queued or in flight,
   * after its track or camera changed.
   *
   * Expected behaviour: only the newest inputs are ever drawn and saved.
   */

  describe('a request whose inputs changed replaces the older one', () => {
    let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;

    const pool = () => {
      if (!ref.current) throw new Error('the pool did not mount');
      return ref.current;
    };

    const moved = (activityId: string): SnapshotRequest => ({
      ...request(activityId),
      coordinates: [
        [9.1, 46.1],
        [9.12, 46.12],
      ],
      camera: { center: [9.11, 46.11], zoom: 12, pitch: 0, bearing: 0 },
    });

    /** Scripts that drew `activityId`, each with the track it was given. */
    const drawn = (activityId: string) =>
      injected.filter((script) => script.includes(`"activityId":"${activityId}"`));

    beforeEach(async () => {
      jest.useFakeTimers();
      ref = React.createRef<TerrainSnapshotWebViewRef>();
      await render(<TerrainSnapshotWebView ref={ref} />);
      post({ type: 'mapReady', workerId: 0 });
      post({ type: 'mapReady', workerId: 1 });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('draws the new inputs of a request still queued, and never the old', () => {
      pool().requestSnapshot(request('busy-0'));
      pool().requestSnapshot(request('busy-1'));
      pool().requestSnapshot(request('a0'));
      pool().requestSnapshot(moved('a0'));

      post({ type: 'snapshot', workerId: 0, activityId: 'busy-0', base64: 'AAAA', gen: 1 });

      const scripts = drawn('a0');
      expect(scripts).toHaveLength(1);
      expect(scripts[0]).toContain('9.12');
      expect(scripts[0]).not.toContain('8.72');
    });

    it('queues a repeat of identical inputs once', () => {
      pool().requestSnapshot(request('busy-0'));
      pool().requestSnapshot(request('busy-1'));
      pool().requestSnapshot(request('a0'));
      pool().requestSnapshot(request('a0'));

      post({ type: 'snapshot', workerId: 0, activityId: 'busy-0', base64: 'AAAA', gen: 1 });

      expect(drawn('a0')).toHaveLength(1);
    });

    it('draws the new inputs after an in-flight render, and saves only those', async () => {
      pool().requestSnapshot(request('a0'));
      pool().requestSnapshot(moved('a0'));

      expect(drawn('a0')).toHaveLength(2);
      expect(drawn('a0')[1]).toContain('9.12');

      await act(async () => {
        post({ type: 'snapshot', workerId: 0, activityId: 'a0', base64: 'AAAA', gen: 1 });
      });
      expect(savedIds()).toEqual([]);

      await act(async () => {
        post({ type: 'snapshot', workerId: 1, activityId: 'a0', base64: 'BBBB', gen: 1 });
      });
      expect(savedIds()).toEqual(['a0']);
    });
  });

  describe('downgraded preview asks again', () => {
    /**
     * Scenario: a card whose terrain drape timed out and was served as a flat
     * stand-in. The athlete comes back on a better connection.
     *
     * Expected behaviour: the card asks again, and stops asking after a few tries
     * so a host that is throttling is not hammered. The image on screen is
     * never taken away to do it, which is why the serving gate and the
     * re-request gate have to disagree.
     */

    const request = (overrides: Partial<SnapshotRequest> = {}): SnapshotRequest => ({
      activityId: 'a1',
      coordinates: [
        [8.7, 47.5],
        [8.72, 47.52],
      ],
      camera: { center: [8.71, 47.51], zoom: 12, pitch: 60, bearing: 0 } as never,
      mapStyle: 'light' as never,
      flat: false,
      ...overrides,
    });

    describe('a downgraded preview asks again, within a cap', () => {
      vaultIt('lets an ordinary request through and spends nothing', () => {
        const attempts = new Map<string, number>();

        expect(allowUpgradeAttempt(attempts, request())).toBe(true);
        expect(attempts.size).toBe(0);
      });

      it('lets an upgrade through until the cap is spent', () => {
        const attempts = new Map<string, number>();

        for (let i = 0; i < MAX_UPGRADE_ATTEMPTS; i++) {
          expect(allowUpgradeAttempt(attempts, request({ upgrade: true }))).toBe(true);
        }

        expect(allowUpgradeAttempt(attempts, request({ upgrade: true }))).toBe(false);
      });

      it('counts per render identity, so another style has its own budget', () => {
        const attempts = new Map<string, number>();
        for (let i = 0; i < MAX_UPGRADE_ATTEMPTS; i++) {
          allowUpgradeAttempt(attempts, request({ upgrade: true }));
        }

        expect(allowUpgradeAttempt(attempts, request({ upgrade: true }))).toBe(false);
        expect(
          allowUpgradeAttempt(attempts, request({ upgrade: true, mapStyle: 'satellite' as never }))
        ).toBe(true);
        expect(allowUpgradeAttempt(attempts, request({ upgrade: true, activityId: 'a2' }))).toBe(
          true
        );
      });

      it('never blocks an ordinary request for a card whose upgrades are spent', () => {
        const attempts = new Map<string, number>();
        for (let i = 0; i < MAX_UPGRADE_ATTEMPTS + 2; i++) {
          allowUpgradeAttempt(attempts, request({ upgrade: true }));
        }

        expect(allowUpgradeAttempt(attempts, request())).toBe(true);
      });
    });
  });

  describe('drape success unlocks upgrades', () => {
    /**
     * Scenario: twenty cards fell back to a flat stand-in last night. Today one
     * other card renders its drape, which is proof the tile host is answering.
     *
     * Expected behaviour: that proof is what re-queues the twenty. Nothing may
     * probe the host to find out, because a throttled host is the likely reason
     * they fell back at all, so a render that just succeeded is the only free
     * signal there is. A flat render is no evidence about terrain and unlocks
     * nothing.
     */

    const request = (
      activityId: string,
      mapStyle: 'light' | 'satellite' = 'light',
      extra: Partial<SnapshotRequest> = {}
    ): SnapshotRequest => ({
      activityId,
      coordinates: [
        [8.7, 47.5],
        [8.72, 47.52],
      ],
      camera: { center: [8.71, 47.51], zoom: 12, pitch: 60, bearing: 0 },
      mapStyle,
      flat: false,
      ...extra,
    });

    const downgraded = (...requests: SnapshotRequest[]) =>
      new Map(requests.map((r) => [`${r.activityId}_${r.mapStyle}_d`, r]));

    describe('a successful drape is what unlocks the cards that fell back', () => {
      it('re-queues every downgraded card of the same style, marked as an upgrade', () => {
        const waiting = downgraded(request('a1'), request('a2'));

        const unlocked = upgradesUnlockedBy(waiting, request('a3'));

        expect(unlocked.map((r) => r.activityId).sort()).toEqual(['a1', 'a2']);
        expect(unlocked.every((r) => r.upgrade === true)).toBe(true);
        expect(unlocked.every((r) => r.flat === false)).toBe(true);
      });

      it('leaves the other style alone', () => {
        const waiting = downgraded(request('a1', 'light'), request('a2', 'satellite'));

        const unlocked = upgradesUnlockedBy(waiting, request('a3', 'satellite'));

        expect(unlocked.map((r) => r.activityId)).toEqual(['a2']);
      });

      it('is no evidence when the render that succeeded was flat', () => {
        const waiting = downgraded(request('a1'));

        expect(upgradesUnlockedBy(waiting, request('a3', 'light', { flat: true }))).toEqual([]);
      });

      vaultIt('is no evidence when the render that succeeded was itself a stand-in', () => {
        const waiting = downgraded(request('a1'));

        expect(
          upgradesUnlockedBy(waiting, request('a3', 'light', { flat: true, standIn: true }))
        ).toEqual([]);
      });

      it('starts each re-queued card at the top of the retry ladder', () => {
        const waiting = downgraded(request('a1', 'light', { _retryAttempt: 1 }));

        expect(upgradesUnlockedBy(waiting, request('a3'))[0]._retryAttempt).toBe(0);
      });

      vaultIt('unlocks nothing when nothing is waiting', () => {
        expect(upgradesUnlockedBy(new Map(), request('a3'))).toEqual([]);
      });
    });
  });

  describe('owed drape kept', () => {
    /**
     * Scenario: a card holds a flat stand-in and is owed a drape, while the pool's
     * queue is full or the card has spent its attempts.
     *
     * Expected behaviour: a refused upgrade costs no attempt and stays owed, and a
     * pull-to-refresh asks for every owed drape again alongside the failed renders.
     */

    const request = (overrides: Partial<SnapshotRequest> = {}): SnapshotRequest => ({
      activityId: 'a1',
      coordinates: [
        [8.7, 47.5],
        [8.72, 47.52],
      ],
      camera: { center: [8.71, 47.51], zoom: 12, pitch: 60, bearing: 0 } as never,
      mapStyle: 'light' as never,
      flat: false,
      ...overrides,
    });

    const fullQueue = (n: number) =>
      Array.from({ length: n }, (_, i) => request({ activityId: `q${i}` }));

    describe('an owed drape is kept', () => {
      it('refuses a background upgrade to a queue of ordinary requests', () => {
        expect(admitToQueue(fullQueue(30), request({ backgroundUpgrade: true }), 30)).toEqual({
          admit: false,
          evict: null,
        });
      });

      it('admits an ordinary request to a full queue by evicting the oldest non-priority one', () => {
        const queue = [request({ activityId: 'p', priority: true }), ...fullQueue(29)];
        expect(admitToQueue(queue, request({ activityId: 'new' }), 30)).toEqual({
          admit: true,
          evict: 1,
        });
      });

      it('admits into a queue with room and evicts nothing', () => {
        expect(admitToQueue(fullQueue(29), request({ backgroundUpgrade: true }), 30)).toEqual({
          admit: true,
          evict: null,
        });
      });

      it('records a refused drape once, newest last, bounded', () => {
        const owed = new Map<string, SnapshotRequest>();
        recordOwedDrape(owed, request({ activityId: 'a' }), 2);
        recordOwedDrape(owed, request({ activityId: 'b' }), 2);
        recordOwedDrape(owed, request({ activityId: 'a' }), 2);
        expect([...owed.keys()]).toEqual([
          requestKey(request({ activityId: 'b' })),
          requestKey(request({ activityId: 'a' })),
        ]);
        recordOwedDrape(owed, request({ activityId: 'c' }), 2);
        expect(owed.size).toBe(2);
        expect(owed.has(requestKey(request({ activityId: 'b' })))).toBe(false);
      });

      it('retries owed drapes as upgrades after the attempts were spent, without duplicates', () => {
        const attempts = new Map<string, number>();
        const owedRequest = request({ activityId: 'o', backgroundUpgrade: true });
        for (let i = 0; i < MAX_UPGRADE_ATTEMPTS; i++) {
          allowUpgradeAttempt(attempts, { ...owedRequest, upgrade: true });
        }
        expect(allowUpgradeAttempt(attempts, { ...owedRequest, upgrade: true })).toBe(false);

        const owed = new Map([[requestKey(owedRequest), owedRequest]]);
        const failedAndOwed = request({ activityId: 'f' });
        owed.set(requestKey(failedAndOwed), failedAndOwed);

        attempts.clear();
        const out = retryRequests([failedAndOwed], owed);

        expect(out.map((r) => r.activityId)).toEqual(['f', 'o']);
        expect(out[0]?.upgrade).toBeUndefined();
        expect(out[1]?.upgrade).toBe(true);
        expect(allowUpgradeAttempt(attempts, out[1] as SnapshotRequest)).toBe(true);
      });

      it('retries nothing when nothing failed and nothing is owed', () => {
        expect(retryRequests([], new Map())).toEqual([]);
      });
    });
  });
});

vaultDescribe('terrainSnapshotCover', () => {
  beforeAll(() => {
    useVariant('react-native-webview', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
    useVariant('@/features/maps/lib/storage/tileCacheSettings', 1);
    useVariant('@/features/maps/lib/snapshotQueueTrace', 1);
    useVariant('@/shared/app', 1);
  });

  describe('TerrainSnapshotWebView', () => {
    it('covers its live map surface with an opaque fill so place labels never show through the feed', async () => {
      const { getByTestId } = await render(<TerrainSnapshotWebView suspended={false} />);
      const cover = getByTestId('terrain-snapshot-cover');
      const style = StyleSheet.flatten(cover.props.style);
      expect(style.backgroundColor).toBe('#ABCDEF');
      expect(style.opacity ?? 1).toBe(1);
    });
  });
});
