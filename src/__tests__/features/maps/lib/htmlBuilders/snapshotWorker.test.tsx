import React from 'react';
import { AppState, View, Platform } from 'react-native';
import { act, render } from '@testing-library/react-native';
import {
  TerrainSnapshotWebView,
  type TerrainSnapshotWebViewRef as TerrainSnapshotWebViewRefSnapshotWorkerClearMapCache,
  TerrainSnapshotWebViewRef,
} from '@/features/maps/components/TerrainSnapshotWebView';
import {
  buildRenderSnapshotScript,
  type SnapshotRequest,
} from '@/features/maps/lib/htmlBuilders/terrainSnapshotScripts';
import {
  buildRecycleSnapshotMapScript,
  SNAPSHOT_BOOT_STYLE,
  buildSnapshotWorkerHtml,
  heartbeatScript,
} from '@/features/maps/lib/htmlBuilders/snapshotWorker';
import {
  releaseMountedSurfaces,
  rebuildReleasedSurfaces,
  recycleDrawnSurfaces,
} from '@/features/maps/lib/mapSurfaceRegistry';
import { subscribeSnapshotFailure } from '@/features/maps/lib/terrainSnapshotEvents';
import { bootWorkerPage } from '@/__tests__/__shared__/snapshotWorkerPage';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { pickSnapshotWorker } from '@/features/maps/lib/snapshotWorkerChoice';

jest.mock('react-native-webview', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-webview', [
    () => ({
      get WebView() {
        return mockWebView;
      },
    }),
    () => require('@/__tests__/__shared__/setupStandIns').webViewStandIn(),
  ])
);

jest.mock('@/features/maps/lib/storage/terrainPreviewCache', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/terrainPreviewCache',
    [
      () => ({
        hasTerrainPreview: () => false,
        isTerrainPreviewDowngraded: () => false,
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

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        basemapStore: () => ({
          setSourceTemplate: mockSetSourceTemplate,
          setCompositeSource: mockSetCompositeSource,
          tileListener: () => ({ ports: [41001, 41002], token: 'a1b2c3d4' }),
        }),
      }),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

const injectedByWorker: string[][] = [[], []];

let mountIndex = 0;

let onMessage: ((event: { nativeEvent: { data: string } }) => void) | null = null;

const mockWebView = React.forwardRef(function MockWebView(
  props: { onMessage: (event: { nativeEvent: { data: string } }) => void },
  ref: React.Ref<{ injectJavaScript: (script: string) => void; reload: () => void }>
) {
  onMessage = props.onMessage;
  const slot = React.useRef<number | null>(null);
  if (slot.current === null) {
    slot.current = mountIndex;
    mountIndex += 1;
  }
  const id = slot.current;
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: (script: string) => {
      injectedByWorker[id]?.push(script);
    },
    reload: () => {},
  }));
  return <View />;
});

const post = (payload: Record<string, unknown>) =>
  act(() => onMessage?.({ nativeEvent: { data: JSON.stringify(payload) } }));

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

const renderedBy = (worker: number) =>
  (injectedByWorker[worker] ?? [])
    .map((script) => /"activityId":"([^"]+)"/.exec(script)?.[1])
    .filter((id): id is string => !!id);

const recyclesOf = (worker: number) =>
  (injectedByWorker[worker] ?? []).filter((s) => s === buildRecycleSnapshotMapScript()).length;

const setAppState = (state: string) =>
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: state });

const mockSetSourceTemplate = jest.fn();

const mockSetCompositeSource = jest.fn();

function onPlatform(os: 'android' | 'ios') {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
}

const satelliteRequest: SnapshotRequest = {
  activityId: 'a1',
  coordinates: [
    [6.1, 46.2],
    [6.2, 46.3],
  ],
  camera: { center: [6.15, 46.25], zoom: 12, bearing: 0, pitch: 60 },
  mapStyle: 'satellite',
};

const flat = { mapStyle: 'light', flat: true };

const drape = { mapStyle: 'light', flat: false };

function worker(id: number, lastRender: { mapStyle: string; flat: boolean } | null) {
  return { worker: id, lastRender };
}

const HTML = buildSnapshotWorkerHtml(2);

function requestSnapshotWorkerBundledAssets(
  mapStyle: SnapshotRequest['mapStyle']
): SnapshotRequest {
  return {
    activityId: 'a1',
    coordinates: [
      [8.5, 47.4],
      [8.6, 47.5],
    ],
    camera: { bearing: 0, pitch: 45, zoom: 12 },
    mapStyle,
  } as SnapshotRequest;
}

afterAll(settleVariants);

describe('snapshotWorker', () => {
  beforeAll(() => {
    useVariant('react-native-webview', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    useVariant('@/features/maps/lib/storage/tileCacheSettings', 0);
    useVariant('veloqrs', 0);
  });

  describe('snapshotWorker', () => {
    beforeAll(() => {
      useVariant('react-native-webview', 0);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
      useVariant('@/features/maps/lib/storage/tileCacheSettings', 0);
      useVariant('veloqrs', 0);
    });

    describe('snapshotWorker', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
      });

      /** What each worker was sent, by mount slot. */

      /** The activities a worker was asked to render, in order. */

      /**
       * Scenario: the feed is focused when the app goes to the background, so the
       * two snapshot workers each hold a MapLibre instance and its GL context.
       * Expected behaviour: the background release reaches both workers as it does
       * every other map surface, a render caught by it goes back on the queue, and
       * the rebuild on return brings each map back in its page.
       */

      describe('the snapshot workers under the background release', () => {
        let ref: React.RefObject<TerrainSnapshotWebViewRef | null>;
        let view: Awaited<ReturnType<typeof render>>;

        const pool = () => {
          if (!ref.current) throw new Error('the pool did not mount');
          return ref.current;
        };

        const workersReady = async () => {
          await post({ type: 'mapReady', workerId: 0 });
          await post({ type: 'mapReady', workerId: 1 });
        };

        const clearInjected = () => {
          for (const sent of injectedByWorker) sent.length = 0;
        };

        beforeEach(async () => {
          jest.useFakeTimers();
          mountIndex = 0;
          clearInjected();
          setAppState('background');
          ref = React.createRef<TerrainSnapshotWebViewRef>();
          view = await render(<TerrainSnapshotWebView ref={ref} suspended={false} />);
          await workersReady();
        });

        afterEach(async () => {
          await view.unmount();
          jest.useRealTimers();
          setAppState('active');
        });

        it('reaches both workers and tears down each map', () => {
          clearInjected();

          expect(releaseMountedSurfaces()).toBe(2);

          for (const worker of [0, 1]) {
            expect(injectedByWorker[worker]).toHaveLength(1);
            expect(injectedByWorker[worker]?.[0]).toContain('_releaseMap');
          }
        });

        it('renders nothing on a released worker until its map is back', async () => {
          releaseMountedSurfaces();
          pool().requestSnapshot(request('a1'));
          expect([...renderedBy(0), ...renderedBy(1)]).toEqual([]);

          setAppState('active');
          expect(rebuildReleasedSurfaces()).toBe(2);
          expect(recyclesOf(0)).toBe(1);
          expect(recyclesOf(1)).toBe(1);
          expect([...renderedBy(0), ...renderedBy(1)]).toEqual([]);

          await post({ type: 'mapReady', workerId: 0 });

          expect(renderedBy(0)).toEqual(['a1']);
        });

        it('puts a render caught by the release back on the queue rather than failing it', async () => {
          const failed: string[] = [];
          const off = subscribeSnapshotFailure('a1', () => failed.push('a1'));
          pool().requestSnapshot(request('a1'));
          expect(renderedBy(0)).toEqual(['a1']);

          releaseMountedSurfaces();
          // A result posted by the torn-down render is not the picture.
          await post({ type: 'snapshot', workerId: 0, activityId: 'a1', base64: 'x', gen: 1 });
          jest.advanceTimersByTime(60_000);
          expect(failed).toEqual([]);

          setAppState('active');
          rebuildReleasedSurfaces();
          await workersReady();

          expect([...renderedBy(0), ...renderedBy(1)]).toEqual(['a1', 'a1']);
          expect(failed).toEqual([]);
          off();
        });

        it('records a native release and rebuilds that worker alone on return', async () => {
          clearInjected();

          await post({ type: 'nativeMapReleased', workerId: 1 });

          expect(injectedByWorker[1]).toEqual([]);
          pool().requestSnapshot(request('a1'));
          pool().requestSnapshot(request('a2'));
          expect(renderedBy(0)).toEqual(['a1']);
          expect(renderedBy(1)).toEqual([]);

          setAppState('active');
          expect(rebuildReleasedSurfaces()).toBe(1);
          expect(recyclesOf(0)).toBe(0);
          expect(recyclesOf(1)).toBe(1);

          await post({ type: 'mapReady', workerId: 1 });
          expect(renderedBy(1)).toEqual(['a2']);
        });

        it('rebuilds at once after a native release that arrives in the foreground', async () => {
          setAppState('active');
          clearInjected();

          await post({ type: 'nativeMapReleased', workerId: 0 });

          expect(recyclesOf(0)).toBe(1);
          expect(rebuildReleasedSurfaces()).toBe(0);
        });

        it('waits for the feed to return before rebuilding a worker it released', async () => {
          await view.rerender(<TerrainSnapshotWebView ref={ref} suspended />);
          releaseMountedSurfaces();
          clearInjected();

          setAppState('active');
          rebuildReleasedSurfaces();
          expect(recyclesOf(0)).toBe(0);
          expect(recyclesOf(1)).toBe(0);

          await view.rerender(<TerrainSnapshotWebView ref={ref} suspended={false} />);

          expect(recyclesOf(0)).toBe(1);
          expect(recyclesOf(1)).toBe(1);
        });

        vaultIt('is forgotten by the registry once unmounted', async () => {
          await view.unmount();
          view = await render(<View />);

          expect(releaseMountedSurfaces()).toBe(0);
        });
      });

      /**
       * Scenario: the snapshot pool mounts two hidden WebViews whenever the feed is
       * focused. Each booted MapLibre on the remote Liberty style at Zurich, so
       * every focus fetched a style document, its TileJSON, sprite, glyphs and a
       * screen of Zurich tiles before the first head card was even assigned. The
       * first render then calls `setStyle` with the style it actually wants and
       * throws all of that away.
       *
       * Expected behaviour: the page boots on an empty inline style. MapLibre fires
       * `load` for one with no request at all, so `mapReady` arrives at parse time
       * and offline alike, and the first request takes the `setStyle` path exactly
       * as it does today because `_currentBaseStyle` is still null.
       */

      vaultDescribe('the snapshot worker page at boot', () => {
        it('boots on a style that names nothing to fetch', () => {
          expect(SNAPSHOT_BOOT_STYLE).toEqual({ version: 8, sources: {}, layers: [] });
        });

        it('asks for no style document before its first request', () => {
          const html = buildSnapshotWorkerHtml(0);

          // The style document is what pulls the TileJSON, the sprite, the glyphs
          // and a screen of tiles behind it, so naming it at boot is the whole cost.
          expect(html).not.toContain('styles/liberty');
          // A boot with no sources asks for no asset either, and the page carries
          // no fallback origin of its own.
          expect(html).not.toContain('tiles.openfreemap.org');
        });

        it('hands the empty style to the map rather than a URL', () => {
          const html = buildSnapshotWorkerHtml(0);

          expect(html).toContain('style: window._bootStyle');
          expect(html).toContain(JSON.stringify(SNAPSHOT_BOOT_STYLE));
        });

        it('leaves the base style unset, so the first request still calls setStyle', () => {
          // The fast path is taken only when `_currentBaseStyle` equals the style
          // being asked for. Booting on the empty style must not claim to hold one,
          // or the first render would jump the camera over an empty map.
          const html = buildSnapshotWorkerHtml(0);

          expect(html).toContain('window._currentBaseStyle = null;');
          expect(html).not.toContain("window._currentBaseStyle = 'liberty'");
        });

        it('keeps posting mapReady from the map load event', () => {
          const html = buildSnapshotWorkerHtml(0);

          expect(html).toContain("window.map.on('load'");
          expect(html).toContain("type: 'mapReady'");
        });
      });

      /**
       * Scenario: the snapshot pool keeps two hidden WebViews mounted for as long as
       * the feed is focused. Each page drives an animation frame loop so a capture
       * has a frame to capture.
       *
       * Expected behaviour: the loop runs while a request is in flight and not
       * between requests. An idle feed, every preview cached and the queue empty,
       * schedules nothing.
       *
       * The heartbeat script is executed here rather than matched as text, so the
       * test fails on what the page does and not on how it is written.
       */

      describe('snapshotWorkerHeartbeat', () => {
        interface Harness {
          window: Record<string, unknown>;
          /** Run every frame currently queued, once. */
          pump: () => void;
          /** How many frames have been requested since the page loaded. */
          requested: () => number;
          posted: string[];
        }

        function run(script: string): Harness {
          let queue: (() => void)[] = [];
          let requested = 0;
          const posted: string[] = [];
          const win: Record<string, unknown> = {
            requestAnimationFrame: (cb: () => void) => {
              requested += 1;
              queue.push(cb);
              return requested;
            },
            ReactNativeWebView: {
              postMessage: (payload: string) => {
                posted.push(payload);
              },
            },
          };
          // The page addresses its own globals bare and through `window`, the way a
          // browser does, so the sandbox has to be both. `has` answers only for what
          // the page owns: trapping every name would hide `JSON` and `Function` from
          // the script and make a thrown lookup look like a passing test.
          const sandbox: Record<string, unknown> = new Proxy(win, {
            has: (target, key) => key === 'window' || key in target,
            get: (target, key) => (key === 'window' ? sandbox : target[key as string]),
            set: (target, key, value) => {
              target[key as string] = value;
              return true;
            },
          });
          new Function('sandbox', `with (sandbox) { ${script} }`)(sandbox);
          return {
            window: win,
            pump: () => {
              const due = queue;
              queue = [];
              due.forEach((cb) => cb());
            },
            requested: () => requested,
            posted,
          };
        }

        function request(): SnapshotRequest {
          return {
            activityId: 'a1',
            coordinates: [
              [8.5, 47.4],
              [8.6, 47.5],
            ],
            camera: { bearing: 0, pitch: 45, zoom: 12 },
            mapStyle: 'dark',
          } as SnapshotRequest;
        }

        describe('the snapshot worker heartbeat', () => {
          vaultIt('schedules no frame while the queue is empty', () => {
            const page = run(heartbeatScript());
            expect(page.requested()).toBe(0);

            page.pump();
            page.pump();
            expect(page.requested()).toBe(0);
          });

          it('runs while a request is in flight', () => {
            const page = run(heartbeatScript());
            (page.window._heartbeat as { start: () => void }).start();

            expect(page.requested()).toBe(1);
            page.pump();
            expect(page.requested()).toBe(2);
            page.pump();
            expect(page.requested()).toBe(3);
          });

          vaultIt('starts once, however many times the request asks', () => {
            const page = run(heartbeatScript());
            const heartbeat = page.window._heartbeat as { start: () => void };
            heartbeat.start();
            heartbeat.start();
            heartbeat.start();

            expect(page.requested()).toBe(1);
          });

          it.each(['snapshot', 'snapshotError'])('stops when the page posts %s', (type) => {
            const page = run(heartbeatScript());
            const bridge = page.window.ReactNativeWebView as { postMessage: (p: string) => void };
            (page.window._heartbeat as { start: () => void }).start();
            page.pump();
            const beforeResult = page.requested();

            bridge.postMessage(JSON.stringify({ type, workerId: 0 }));
            page.pump();

            expect(page.requested()).toBe(beforeResult);
            expect(page.posted).toHaveLength(1);
          });

          it('keeps running through a log line, which is not a result', () => {
            const page = run(heartbeatScript());
            const bridge = page.window.ReactNativeWebView as { postMessage: (p: string) => void };
            (page.window._heartbeat as { start: () => void }).start();

            bridge.postMessage(JSON.stringify({ type: 'log', message: 'still going' }));
            page.pump();
            page.pump();

            expect(page.requested()).toBeGreaterThan(2);
          });

          it('can be restarted for the next request', () => {
            const page = run(heartbeatScript());
            const heartbeat = page.window._heartbeat as { start: () => void; stop: () => void };
            heartbeat.start();
            page.pump();
            heartbeat.stop();
            page.pump();
            const idle = page.requested();

            heartbeat.start();
            expect(page.requested()).toBe(idle + 1);
          });

          it('survives a bridge that is not there yet', () => {
            expect(() => {
              new Function('window', `with (window) { ${heartbeatScript()} }`)({
                requestAnimationFrame: () => 1,
              });
            }).not.toThrow();
          });
        });

        describe('the worker page and the render script agree', () => {
          vaultIt('the page carries the heartbeat and starts none of it at load', () => {
            const html = buildSnapshotWorkerHtml(2);
            expect(html).toContain('window._heartbeat');
            expect(html).not.toContain('requestAnimationFrame(rafHeartbeat)');
          });

          it('a queued request is what starts it', () => {
            jest.useFakeTimers();
            try {
              const page = bootWorkerPage();
              const heartbeat = page.window._heartbeat as { isRunning: () => boolean };
              expect(heartbeat.isRunning()).toBe(false);

              page.render(request(), 1);

              expect(heartbeat.isRunning()).toBe(true);
            } finally {
              jest.clearAllTimers();
              jest.useRealTimers();
            }
          });
        });
      });

      /**
       * Scenario: the feed's preview workers are map pages of their own, and they
       * registered their own copies of the cache protocols. Whatever transport the
       * interactive surfaces moved to, the preview path kept a second cache beside
       * it that nothing budgeted and Rust could not see.
       *
       * Expected behaviour: a preview's imagery goes wherever the interactive
       * surfaces' does, which on Android is the intercept and the Rust store. The
       * worker page registers a protocol only where a style it is given can ask for
       * one.
       */

      vaultDescribe('snapshotWorkerTransport', () => {
        beforeEach(() => {
          mockSetSourceTemplate.mockClear();
          onPlatform('android');
        });

        afterEach(() => onPlatform('ios'));

        vaultDescribe('the worker page', () => {
          /**
           * The vector rewrite points at the interceptor, so no style the worker is
           * ever given names `cached-vector://`. The handler and
           * its `veloq-vector-v1` bucket were registered for a source that cannot reach
           * them.
           */
          it('registers no vector protocol, because no style it is given asks for one', () => {
            const html = buildSnapshotWorkerHtml(0);

            expect(html).not.toContain("addProtocol('cached-vector'");
            // The bucket itself, not the shared budget table, which lists every cache
            // a page may hold and opens none of them.
            expect(html).not.toContain("VECTOR_CACHE = 'veloq-vector-v1'");
            expect(html).not.toContain('caches.open(VECTOR_CACHE)');
          });

          it('registers no terrain protocol, because its DEM comes through the intercept', () => {
            expect(buildSnapshotWorkerHtml(0)).not.toContain("addProtocol('cached-terrain'");
          });
        });

        vaultDescribe('a preview render on Android', () => {
          it('draws its imagery through the loopback listener, not the page cache', () => {
            const script = buildRenderSnapshotScript(satelliteRequest, 0, 1);

            expect(script).toContain('http://127.0.0.1:41001/a1b2c3d4/satellite-global/');
            expect(script).toContain('http://127.0.0.1:41002/a1b2c3d4/satellite-global/');
            expect(script).not.toContain('cached-satellite://');
            expect(mockSetSourceTemplate).toHaveBeenCalledWith(
              'satellite-swisstopo',
              expect.stringContaining('wmts.geo.admin.ch')
            );
          });
        });
      });
    });

    describe('snapshotWorker.clearMapCache', () => {
      beforeAll(() => {
        useVariant('veloqrs', 1);
      });

      /**
       * Scenario: one snapshot worker has drawn a map and the other has drawn nothing.
       * The athlete clears the map cache while the pool sits idle, before its own
       * idle countdown has run.
       * Expected behaviour: the worker that drew rebuilds its map at once, so the
       * raster tiles its page holds are freed. The worker that never drew is left
       * alone, and a worker mid-render is not torn down under its render.
       */

      describe('clearing the map cache with the snapshot pool idle', () => {
        let ref: React.RefObject<TerrainSnapshotWebViewRefSnapshotWorkerClearMapCache | null>;
        let view: Awaited<ReturnType<typeof render>>;

        const land = async (workerId: number, activityId: string) => {
          await post({
            type: 'snapshot',
            workerId,
            activityId,
            mapStyle: 'light',
            base64: 'AAAA',
            gen: 1,
          });
          await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
          });
        };

        beforeEach(async () => {
          jest.useFakeTimers();
          mountIndex = 0;
          for (const sent of injectedByWorker) sent.length = 0;
          ref = React.createRef<TerrainSnapshotWebViewRefSnapshotWorkerClearMapCache>();
          view = await render(<TerrainSnapshotWebView ref={ref} />);
          await post({ type: 'mapReady', workerId: 0 });
          await post({ type: 'mapReady', workerId: 1 });
        });

        afterEach(async () => {
          await view.unmount();
          jest.useRealTimers();
        });

        it('rebuilds the worker that drew and leaves the one that did not', async () => {
          ref.current?.requestSnapshot(request('a0'));
          await land(0, 'a0');

          expect(recycleDrawnSurfaces()).toBe(1);

          expect(recyclesOf(0)).toBe(1);
          expect(recyclesOf(1)).toBe(0);
        });

        it('rebuilds nothing on a second clear before the new map is ready', async () => {
          ref.current?.requestSnapshot(request('a0'));
          await land(0, 'a0');
          recycleDrawnSurfaces();

          expect(recycleDrawnSurfaces()).toBe(0);
          expect(recyclesOf(0)).toBe(1);
        });

        it('rebuilds nothing when no worker has drawn', () => {
          expect(recycleDrawnSurfaces()).toBe(0);
          expect(recyclesOf(0) + recyclesOf(1)).toBe(0);
        });

        it('leaves a worker alone while it is mid-render', () => {
          ref.current?.requestSnapshot(request('a0'));

          expect(recycleDrawnSurfaces()).toBe(0);
          expect(recyclesOf(0)).toBe(0);
        });
      });
    });
  });

  describe('snapshotWorkerChoice', () => {
    beforeAll(() => {
      useVariant('react-native-webview', 1);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
      useVariant('@/features/maps/lib/storage/tileCacheSettings', 1);
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: in `smart` 3D mode the feed mixes flat and drape cards by whether
     * the ride has terrain worth draping. The pool handed each request to
     * whichever worker was free first, so a feed of ride, run, ride, run gave each
     * worker flat, drape, flat, drape, and every render rebuilt the whole style
     * instead of jumping the camera over the one already mounted.
     *
     * Expected behaviour: a request prefers a free worker that already holds its
     * style and mode, and is never held back when none does.
     */

    describe('which worker takes the next render', () => {
      vaultIt('prefers the one that last drew the same thing', () => {
        const free = [worker(0, drape), worker(1, flat)];

        expect(pickSnapshotWorker(free, flat)).toBe(1);
        expect(pickSnapshotWorker(free, drape)).toBe(0);
      });

      it('sends it out anyway when no free worker matches', () => {
        // An idle worker is worth more than a fast path.
        const free = [worker(0, drape)];

        expect(pickSnapshotWorker(free, flat)).toBe(0);
      });

      vaultIt('holds nothing back when every free worker holds the wrong style', () => {
        // A priority render is the card the athlete is looking at, and an idle
        // worker is worth more than a fast path either way.
        const free = [worker(0, drape), worker(1, drape)];

        expect(pickSnapshotWorker(free, flat)).toBe(0);
      });

      vaultIt('tells two modes of the same style apart', () => {
        const free = [worker(0, { mapStyle: 'light', flat: false })];

        expect(pickSnapshotWorker(free, { mapStyle: 'light', flat: true })).toBe(0);
        expect(pickSnapshotWorker([worker(0, { mapStyle: 'light', flat: true })], flat)).toBe(0);
      });

      vaultIt('tells two styles of the same mode apart', () => {
        const free = [
          worker(0, { mapStyle: 'dark', flat: true }),
          worker(1, { mapStyle: 'light', flat: true }),
        ];

        expect(pickSnapshotWorker(free, { mapStyle: 'light', flat: true })).toBe(1);
      });

      vaultIt('treats an absent flat as a drape, which is what the page does', () => {
        const free = [worker(0, { mapStyle: 'light', flat: true }), worker(1, drape)];

        expect(pickSnapshotWorker(free, { mapStyle: 'light' })).toBe(1);
      });

      vaultIt('takes the first free worker when none has drawn anything yet', () => {
        expect(pickSnapshotWorker([worker(0, null), worker(1, null)], flat)).toBe(0);
      });

      vaultIt('answers null when nothing is free', () => {
        expect(pickSnapshotWorker([], flat)).toBeNull();
      });
    });
  });

  vaultDescribe('snapshotWorkerTileCache', () => {
    beforeAll(() => {
      useVariant('react-native-webview', 1);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
      useVariant('@/features/maps/lib/storage/tileCacheSettings', 1);
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: the feed scrolls to further pages and the pool renders a preview
     * for each new card. A MapLibre map keeps a tile cache per source sized to
     * five zoom levels of its viewport, and every tile it evicts hands its GPU
     * texture to a pool the map frees only when it is removed. The worker maps
     * live as long as the feed, so each one grew to the largest set of tiles it
     * ever held, and GPU memory stepped up with the first scrolled pages and
     * stayed there for the session.
     *
     * Expected behaviour: a worker map keeps no tile beyond the render in hand.
     * Its texture pool is then bounded by the tiles one preview draws, and a
     * repeated tile comes back from the device's tile store rather than from GPU
     * memory held between previews.
     */

    describe('the snapshot worker map', () => {
      it('keeps no tile cache between previews', () => {
        const page = bootWorkerPage();

        expect(page.mapOptions.maxTileCacheSize).toBe(0);
      });
    });
  });
});

vaultDescribe('snapshot-worker-bundled-assets', () => {
  beforeAll(() => {
    useVariant('react-native-webview', 1);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
    useVariant('@/features/maps/lib/storage/tileCacheSettings', 1);
    useVariant('veloqrs', 1);
  });

  /**
   * Scenario: the feed's terrain previews are rendered by the snapshot worker
   * WebView, and the sprite and Latin glyph ranges ship in the app.
   *
   * Expected behaviour: the worker's styles name them on the page origin and the
   * interceptor answers, like the interactive surfaces, so a preview generated
   * with no radio carries the same place names the map does and the page keeps
   * no protocol of its own for them.
   */

  describe('the snapshot worker reads bundled basemap assets through the interceptor', () => {
    it('registers no asset protocol and posts no asset request', () => {
      expect(HTML).not.toContain("addProtocol('bundled'");
      expect(HTML).not.toContain('bundledAssetRequest');
    });

    it('gives each worker in flight its own identity to reply to', () => {
      for (const id of [0, 1, 2]) {
        const html = buildSnapshotWorkerHtml(id);
        expect(html).toContain(`window._workerId = ${id};`);
      }
    });

    it('registers no protocol at all, the interceptor answers every request', () => {
      expect(HTML).not.toContain('addProtocol(');
    });

    it('points every style at the interceptor', () => {
      for (const style of ['light', 'dark', 'satellite'] as const) {
        const script = buildRenderSnapshotScript(requestSnapshotWorkerBundledAssets(style), 2, 1);
        expect(script).toContain('veloq-asset/fonts/');
        expect(script).not.toContain('tiles.openfreemap.org/fonts/');
      }
    });

    it('fetches no light style by URL', () => {
      const script = buildRenderSnapshotScript(requestSnapshotWorkerBundledAssets('light'), 2, 1);
      expect(script).not.toContain('tiles.openfreemap.org/styles/liberty');
    });
  });
});
