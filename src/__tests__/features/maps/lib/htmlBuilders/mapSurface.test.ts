import {
  buildMapSurfaceHtml,
  buildApplyScript,
  SURFACE_HIT_TEST_RADIUS_PX,
  buildFitBoundsScript,
  buildResetOrientationScript,
  buildSetCameraScript,
  type MapSurfaceHtmlConfig as MapSurfaceHtmlConfigMapCameraReduceMotion,
  type MapSurfaceHtmlConfig,
  MapSourceSpec,
  MapCameraSpec,
  type MapLayerSpec,
} from '@/features/maps/lib/htmlBuilders/mapSurface';
import { jsNumber } from '@/features/maps/lib/webViewLiterals';
import vm from 'vm';
import {
  GROWING_LINE_REDRAW_MS,
  MAP_SURFACE_READY_TIMEOUT_MS,
} from '@/features/maps/lib/mapBudgets';
import { REGIONAL_INTERACTIVE_LAYERS } from '@/features/maps/lib/regionalMapLayerSpecs';
import { MAX_MAP_PITCH, visibleInsetScript } from '@/features/maps/lib/htmlBuilders/shared';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { surfaceRuntimeScript } from '@/features/maps/lib/htmlBuilders/mapSurfaceScripts';
import {
  MAPLIBRE_GL_CSS_FILE,
  MAPLIBRE_GL_JS_FILE,
  MAPLIBRE_GL_VERSION,
} from '@/features/maps/assets/maplibreRenderer.generated';
import {
  buildMapSurfaceHtml as buildMapSurfaceHtmlBundledMaplibreRenderer,
  buildSnapshotWorkerHtml,
  mapLibreHead,
} from '@/features/maps/lib/htmlBuilders';
import { mapPageBaseUrl } from '@/features/maps/lib/tileTransport';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

const HOSTILE = '1;globalThis.__injected=1//' as unknown as number;

function surfaceConfig(camera: MapSurfaceHtmlConfig['camera']): MapSurfaceHtmlConfig {
  return {
    style: 'light',
    camera,
    interaction: { scroll: true, zoom: true, rotate: true, pitch: false },
    devicePixelRatio: 2,
    reduceMotion: false,
    regionChangeThrottleMs: 100,
  };
}

function extractPageScript(html: string): string {
  const blocks = [
    ...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*maplibre-gl)[^>]*>([\s\S]*?)<\/script>/g),
  ];
  expect(blocks.length).toBe(1);
  return blocks[0][1];
}

function config(): MapSurfaceHtmlConfig {
  return {
    style: 'light',
    camera: { center: [7.448, 46.949], zoom: 12 },
    interaction: { scroll: true, zoom: true, rotate: true, pitch: false },
    devicePixelRatio: 2,
    reduceMotion: false,
    regionChangeThrottleMs: 100,
  };
}

type Line = GeoJSON.FeatureCollection<GeoJSON.LineString>;

interface FakeSource {
  added: Line;
  setData: jest.Mock;
  /** The page grows the object it handed over, so the count is taken at the call. */
  drawn: number[];
}

const pointCount = (data: Line) => data.features[0].geometry.coordinates.length;

interface Page {
  fire: (event: string, payload?: unknown) => void;
  run: (script: string) => void;
  sources: Record<string, FakeSource>;
  /** How many points each `setData` on a source carried, in order. */
  drawn: (id: string) => number[];
}

function runPage(posted: string[] = []): Page {
  const handlers: Record<string, ((payload?: unknown) => void)[]> = {};
  const register = (event: string, fn: (payload?: unknown) => void) => {
    (handlers[event] ??= []).push(fn);
  };
  const sources: Record<string, FakeSource> = {};
  const map = {
    on: register,
    once: register,
    off: jest.fn(),
    addSource: (id: string, definition: { data: Line }) => {
      const drawn: number[] = [];
      sources[id] = {
        added: JSON.parse(JSON.stringify(definition.data)),
        setData: jest.fn((data: Line) => drawn.push(pointCount(data))),
        drawn,
      };
    },
    removeSource: (id: string) => {
      delete sources[id];
    },
    addLayer: jest.fn(),
    removeLayer: jest.fn(),
    getSource: (id: string) => sources[id],
    getLayer: () => undefined,
    hasImage: () => true,
    resize: jest.fn(),
    getCanvas: () => ({ style: {} }),
    getCanvasContainer: () => ({ addEventListener: () => {}, style: {} }),
    getCenter: () => ({ lng: 7.448, lat: 46.949 }),
    getZoom: () => 12,
    getBearing: () => 0,
    getPitch: () => 0,
    getBounds: () => ({
      toArray: () => [
        [7.4, 46.9],
        [7.5, 47],
      ],
    }),
    touchZoomRotate: { disableRotation: jest.fn(), enable: jest.fn(), disable: jest.fn() },
    dragRotate: { disable: jest.fn(), enable: jest.fn() },
    fitBounds: jest.fn(),
    easeTo: jest.fn(),
    setStyle: jest.fn(),
  };

  const sandbox: Record<string, unknown> = {
    JSON,
    Math,
    Date,
    String,
    Number,
    Array,
    Object,
    Promise,
    Error,
    console: { log: () => {}, warn: () => {} },
    setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    setInterval: (fn: () => void, ms?: number) => setInterval(fn, ms),
    clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id),
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
    caches: {
      open: () =>
        Promise.resolve({
          match: () => Promise.resolve(undefined),
          put: () => {},
          keys: () => Promise.resolve([]),
          delete: () => {},
        }),
    },
    URL: { createObjectURL: () => 'blob:stub', revokeObjectURL: () => {} },
    Image: function Image(this: Record<string, unknown>) {
      this.src = '';
    },
    document: { getElementById: () => ({ addEventListener: () => {}, style: {} }) },
    addEventListener: () => {},
    ReactNativeWebView: { postMessage: (message: string) => posted.push(message) },
    maplibregl: {
      addProtocol: () => {},
      Map: function MapCtor() {
        return map;
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(extractPageScript(buildMapSurfaceHtml(config())), context);

  return {
    fire: (event, payload) => (handlers[event] ?? []).forEach((fn) => fn(payload)),
    run: (script) => vm.runInContext(script, context),
    sources,
    drawn: (id) => sources[id]?.drawn ?? [],
  };
}

const ROUTE = 'trail-line';

function line(count: number): MapSourceSpec {
  return {
    kind: 'geojson',
    growing: true,
    data: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: Array.from({ length: count }, (_, i) => [8 + i * 1e-4, 47]),
          },
        },
      ],
    },
  };
}

let next = 1000;

const fix = (): GeoJSON.Position => [9 + next++ * 1e-5, 47];

function loadedPage(initial = 2): Page {
  const page = runPage();
  page.fire('load');
  page.run(buildApplyScript({ images: [], sources: { [ROUTE]: line(initial) } }));
  return page;
}

function buildConfig(overrides: Partial<MapSurfaceHtmlConfig> = {}): MapSurfaceHtmlConfig {
  return {
    style: 'light',
    camera: { center: [7.448, 46.949], zoom: 12 },
    interaction: { scroll: true, zoom: true, rotate: true, pitch: false },
    devicePixelRatio: 2,
    reduceMotion: false,
    regionChangeThrottleMs: 100,
    ...overrides,
  };
}

type Posted = { type: string; [key: string]: unknown };

interface FakeMap {
  fire: (event: string, payload?: unknown) => void;
}

interface RunResult {
  posted: Posted[];
  map: FakeMap | null;
  errorListeners: ((event: { message: string }) => void)[];
  window: Record<string, unknown>;
}

function runPageMapSurfaceLoadWatchdog(
  options: { withMapLibre?: boolean; mapFactory?: () => FakeMap } = {}
): RunResult {
  const { withMapLibre = true, mapFactory } = options;
  const posted: Posted[] = [];
  const errorListeners: ((event: { message: string }) => void)[] = [];
  let map: FakeMap | null = null;

  const makeMap = (): FakeMap => {
    if (mapFactory) return mapFactory();
    const handlers: Record<string, ((payload?: unknown) => void)[]> = {};
    const register = (event: string, fn: (payload?: unknown) => void) => {
      (handlers[event] ??= []).push(fn);
    };
    return {
      fire: (event: string, payload?: unknown) =>
        (handlers[event] ?? []).forEach((fn) => fn(payload)),
      on: register,
      once: register,
      off: jest.fn(),
      addSource: jest.fn(),
      addLayer: jest.fn(),
      getSource: jest.fn(() => undefined),
      getLayer: jest.fn(() => undefined),
      resize: jest.fn(),
      getCanvas: () => ({ style: {} }),
      getCanvasContainer: () => ({ addEventListener: () => {}, style: {} }),
      getCenter: () => ({ lng: 7.448, lat: 46.949 }),
      getZoom: () => 12,
      getBearing: () => 0,
      getPitch: () => 0,
      getBounds: () => ({
        getWest: () => 7.4,
        getEast: () => 7.5,
        getNorth: () => 47,
        getSouth: () => 46.9,
        toArray: () => [
          [7.4, 46.9],
          [7.5, 47],
        ],
      }),
      touchZoomRotate: { disableRotation: jest.fn(), enable: jest.fn(), disable: jest.fn() },
      dragRotate: { disable: jest.fn(), enable: jest.fn() },
      fitBounds: jest.fn(),
      easeTo: jest.fn(),
      setStyle: jest.fn(),
      getStyle: () => ({
        sources: {
          streets: {
            type: 'vector',
            tiles: [
              'http://127.0.0.1:41001/tok/streets/{z}/{x}/{y}.pbf',
              'http://127.0.0.1:41002/tok/streets/{z}/{x}/{y}.pbf',
            ],
          },
        },
      }),
    } as unknown as FakeMap;
  };

  const sandbox: Record<string, unknown> = {
    JSON,
    Math,
    Date,
    String,
    Number,
    Array,
    Object,
    Promise,
    Error,
    console: { log: () => {}, warn: () => {} },
    setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    setInterval: (fn: () => void, ms?: number) => setInterval(fn, ms),
    clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id),
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
    caches: {
      open: () =>
        Promise.resolve({
          match: () => Promise.resolve(undefined),
          put: () => {},
          keys: () => Promise.resolve([]),
          delete: () => {},
        }),
    },
    URL: { createObjectURL: () => 'blob:stub', revokeObjectURL: () => {} },
    Image: function Image(this: Record<string, unknown>) {
      this.src = '';
    },
    document: { getElementById: () => ({ addEventListener: () => {}, style: {} }) },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.ReactNativeWebView = {
    postMessage: (raw: string) => posted.push(JSON.parse(raw) as Posted),
  };
  sandbox.addEventListener = (event: string, fn: (e: { message: string }) => void) => {
    if (event === 'error') errorListeners.push(fn);
  };

  if (withMapLibre) {
    sandbox.maplibregl = {
      addProtocol: () => {},
      Map: function MapCtor(this: unknown) {
        map = makeMap();
        return map;
      },
    };
  }

  try {
    vm.runInNewContext(extractPageScript(buildMapSurfaceHtml(buildConfig())), sandbox);
  } catch {
    // A page that cannot reach maplibregl throws at the top level, exactly as
    // it does in the WebView. The window error handler is what has to report it.
    errorListeners.forEach((fn) => fn({ message: 'maplibregl is not defined' }));
  }
  return { posted, map, errorListeners, window: sandbox };
}

const typesOf = (posted: Posted[]) =>
  posted.map((m) => m.type).filter((t) => t === 'mapReady' || t === 'mapFailed');

const BOUNDS = { sw: [7.2, 46.1] as [number, number], ne: [7.4, 46.3] as [number, number] };

const PADDING = { top: 90, right: 40, bottom: 430, left: 40 };

const FIT = { center: { lng: 7.3, lat: 46.2 }, zoom: 11 };

type Size = { clientWidth: number; clientHeight: number };

function runPageMapSurfaceOpeningFit(camera: MapCameraSpec, size: Size) {
  const handlers: Record<string, ((payload?: unknown) => void)[]> = {};
  const container = { ...size };
  const calls = {
    jumpTo: [] as Record<string, unknown>[],
    fitBounds: [] as unknown[][],
    cameraForBounds: 0,
  };
  const map = {
    on: (event: string, fn: () => void) => (handlers[event] ??= []).push(fn),
    once: (event: string, fn: () => void) => (handlers[event] ??= []).push(fn),
    off: (event: string, fn: () => void) => {
      handlers[event] = (handlers[event] ?? []).filter((h) => h !== fn);
    },
    getContainer: () => container,
    getCenter: () => ({ lng: 0, lat: 0 }),
    getZoom: () => 0,
    getBearing: () => 0,
    getPitch: () => 0,
    unproject: () => ({ lng: 7.3, lat: 46.2 }),
    cameraForBounds: (_bounds: unknown, options: Record<string, unknown>) => {
      calls.cameraForBounds += 1;
      // The library's fit is NaN when a key it reads is present and undefined.
      return 'maxZoom' in options && options.maxZoom === undefined ? null : FIT;
    },
    jumpTo: (options: Record<string, unknown>) => calls.jumpTo.push(options),
    easeTo: jest.fn(),
    fitBounds: (...args: unknown[]) => calls.fitBounds.push(args),
    resize: jest.fn(),
    getCanvas: () => ({ style: {} }),
    getCanvasContainer: () => ({ addEventListener: () => {}, style: {} }),
    touchZoomRotate: { disableRotation: jest.fn() },
    dragRotate: { disable: jest.fn() },
    getStyle: () => ({ sources: {} }),
    addSource: jest.fn(),
    addLayer: jest.fn(),
    getSource: () => undefined,
    getLayer: () => undefined,
    setStyle: jest.fn(),
  };

  const sandbox: Record<string, unknown> = {
    JSON,
    Math,
    Date,
    String,
    Number,
    Array,
    Object,
    Promise,
    Error,
    console: { log: () => {}, warn: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: () => 0,
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
    caches: { open: () => Promise.resolve({ match: () => Promise.resolve(undefined) }) },
    URL: { createObjectURL: () => 'blob:stub', revokeObjectURL: () => {} },
    Image: function Image() {},
    document: { getElementById: () => ({ addEventListener: () => {}, style: {} }) },
    addEventListener: () => {},
    maplibregl: {
      addProtocol: () => {},
      Map: function MapCtor() {
        return map;
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.ReactNativeWebView = { postMessage: () => {} };

  const html = buildMapSurfaceHtml({
    style: 'light',
    camera,
    interaction: { scroll: true, zoom: true, rotate: true, pitch: false },
    devicePixelRatio: 2,
    reduceMotion: false,
    regionChangeThrottleMs: 100,
  });
  const script = [
    ...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*maplibre-gl)[^>]*>([\s\S]*?)<\/script>/g),
  ][0][1];
  vm.runInNewContext(script, sandbox);

  const resize = (next: Size) => {
    Object.assign(container, next);
    (handlers.resize ?? []).slice().forEach((fn) => fn());
  };
  return { calls, resize };
}

const sized = (calls: ReturnType<typeof runPageMapSurfaceOpeningFit>['calls']) =>
  calls.jumpTo.filter((options) => options.zoom === FIT.zoom);

const EMPTY: Size = { clientWidth: 0, clientHeight: 0 };

type Move = { method: string; options: Record<string, unknown> };

function durationOf(move: Move): number {
  if (move.method === 'jumpTo') return 0;
  const duration = move.options.duration;
  return typeof duration === 'number' ? duration : -1;
}

function runInjected(script: string, reduceMotion: boolean): Move[] {
  const moves: Move[] = [];
  const record =
    (method: string, optionsAt: number) =>
    (...args: unknown[]) =>
      moves.push({ method, options: (args[optionsAt] ?? {}) as Record<string, unknown> });
  const sandbox: Record<string, unknown> = {
    JSON,
    map: {
      jumpTo: record('jumpTo', 0),
      easeTo: record('easeTo', 0),
      flyTo: record('flyTo', 0),
      fitBounds: record('fitBounds', 1),
      getContainer: () => ({ clientWidth: 400, clientHeight: 600 }),
      unproject: ([x, y]: number[]) => ({ lng: x, lat: y }),
      getCenter: () => ({ lng: 7.45, lat: 46.95 }),
      getZoom: () => 12,
      getBearing: () => 0,
      getPitch: () => 0,
      cameraForBounds: () => ({ center: { lng: 7.45, lat: 46.95 }, zoom: 13 }),
    },
    _veloqReduceMotion: reduceMotion,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(visibleInsetScript(), sandbox);
  vm.runInNewContext(script, sandbox);
  return moves;
}

const BOUNDSMapCameraReduceMotion = {
  sw: [7.4, 46.9] as [number, number],
  ne: [7.5, 47] as [number, number],
};

const SCRIPTS: { name: string; script: string; duration: number }[] = [
  {
    name: 'a centre and zoom camera',
    script: buildSetCameraScript({ center: [7.45, 46.95], zoom: 13 }, 400),
    duration: 400,
  },
  {
    name: 'a bounds camera',
    script: buildSetCameraScript({ bounds: BOUNDSMapCameraReduceMotion }, 400),
    duration: 400,
  },
  {
    name: 'a bounds fit',
    script: buildFitBoundsScript(BOUNDSMapCameraReduceMotion, 40, 400),
    duration: 400,
  },
  { name: 'the orientation reset', script: buildResetOrientationScript(), duration: 500 },
];

function mapOptionsOf(html: string): {
  options: Record<string, unknown> | null;
  pageFlag: unknown;
} {
  let options: Record<string, unknown> | null = null;
  const sandbox: Record<string, unknown> = {
    JSON,
    Math,
    Date,
    String,
    Number,
    Array,
    Object,
    Promise,
    Error,
    console: { log: () => {}, warn: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: () => 0,
    fetch: () => new Promise(() => {}),
    caches: {
      keys: () => new Promise(() => {}),
      open: () => new Promise(() => {}),
      delete: () => new Promise(() => {}),
    },
    document: { getElementById: () => ({ addEventListener: () => {}, style: {} }) },
    addEventListener: () => {},
    maplibregl: {
      addProtocol: () => {},
      Map: function MapCtor(given: Record<string, unknown>) {
        options = given;
        // The rest of the page is not under test here.
        throw new Error('stop');
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(extractPageScript(html), sandbox);
  return { options, pageFlag: sandbox._veloqReduceMotion };
}

function surfaceConfigMapCameraReduceMotion(
  reduceMotion: boolean
): MapSurfaceHtmlConfigMapCameraReduceMotion {
  return {
    style: 'light',
    camera: { center: [7.448, 46.949], zoom: 12 },
    interaction: { scroll: true, zoom: true, rotate: true, pitch: false },
    devicePixelRatio: 2,
    regionChangeThrottleMs: 100,
    reduceMotion,
  };
}

const configMapSurfaceScripts: MapSurfaceHtmlConfig = {
  style: 'light',
  camera: { center: [7.448, 46.949], zoom: 12 },
  interaction: { scroll: true, zoom: true, rotate: true, pitch: false },
  devicePixelRatio: 2,
  reduceMotion: false,
  regionChangeThrottleMs: 100,
};

const GRADIENT = ['interpolate', ['linear'], ['line-progress'], 0, '#ffffff', 1, '#000000'];

const banded: MapLayerSpec = {
  id: 'route-line',
  type: 'line',
  source: 'route',
  layout: { 'line-cap': 'round' },
  paint: { 'line-gradient': GRADIENT, 'line-width': 4 },
  minzoom: 10,
  filter: ['==', ['get', 'band'], 1],
};

const plain: MapLayerSpec = {
  id: 'route-line',
  type: 'line',
  source: 'route',
  layout: { 'line-cap': 'round' },
  paint: { 'line-color': '#ff0000', 'line-width': 4 },
};

function runPageMapSurfaceScripts() {
  const present = new Set<string>();
  const map = {
    getLayer: (id: string) => (present.has(id) ? { id } : undefined),
    addLayer: jest.fn((definition: { id: string }) => {
      present.add(definition.id);
    }),
    removeLayer: jest.fn(),
    setPaintProperty: jest.fn(),
    setLayoutProperty: jest.fn(),
    setFilter: jest.fn(),
    setLayerZoomRange: jest.fn(),
    getSource: () => undefined,
    hasImage: () => true,
  };
  const window: Record<string, unknown> = { map, _rn_log: jest.fn() };
  const context = vm.createContext({ window, setTimeout, clearTimeout, console });
  vm.runInContext(surfaceRuntimeScript(configMapSurfaceScripts), context);
  const veloq = window._veloq as {
    ready: boolean;
    apply: (patch: unknown) => void;
  };
  veloq.ready = true;
  const show = (layers: MapLayerSpec[]) => veloq.apply({ images: [], layers });
  return { map, show };
}

type PostedMapSurfaceScripts = Record<string, unknown>;

const LEAF = {
  type: 'Feature',
  properties: { id: 'orchard-7' },
  geometry: { type: 'Point', coordinates: [7.4, 46.9] },
};

function promiseSource(outcome: 'resolve' | 'reject') {
  const settle = <T>(value: T) =>
    outcome === 'resolve' ? Promise.resolve(value) : Promise.reject(new Error('worker gone'));
  return {
    getClusterLeaves: jest.fn((_id: number, _limit: number, _offset: number) => settle([LEAF])),
    getClusterExpansionZoom: jest.fn((_id: number) => settle(14)),
  };
}

function runPageMapSurfaceClusterAnswers(source: unknown) {
  const posted: PostedMapSurfaceScripts[] = [];
  const window: Record<string, unknown> = {
    ReactNativeWebView: { postMessage: (message: string) => posted.push(JSON.parse(message)) },
    map: { getSource: () => source },
  };
  const context = vm.createContext({ window, setTimeout, clearTimeout, console });
  vm.runInContext(surfaceRuntimeScript(configMapSurfaceScripts), context);
  const veloq = window._veloq as Record<string, (...args: unknown[]) => void>;
  return { posted, veloq };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

const pages: [string, string][] = [
  [
    'map surface',
    buildMapSurfaceHtmlBundledMaplibreRenderer({
      style: 'light',
      camera: { center: [0, 0], zoom: 10 },
      interaction: {},
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any),
  ],
  ['snapshot worker', buildSnapshotWorkerHtml(0)],
];

const rendererUrl = `${mapPageBaseUrl()}veloq-asset/${MAPLIBRE_GL_JS_FILE}`;

const stylesheetUrl = `${mapPageBaseUrl()}veloq-asset/${MAPLIBRE_GL_CSS_FILE}`;

afterAll(settleVariants);

describe('mapSurface', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
  });

  describe('mapSurface', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/shared/native/engine', 0);
    });

    describe('mapSurface', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
        useVariant('@/shared/native/engine', 0);
      });

      describe('mapSurface.storedCamera', () => {
        beforeAll(() => {
          useVariant('veloqrs', 0);
          useVariant('@/shared/native/engine', 0);
        });

        /**
         * Scenario: saved cameras are read back from settings that a restored backup
         * writes verbatim, and the map pages are built by writing each camera number
         * bare into page script. A stored zoom of `"1;evil()//"` ran as code, and a
         * centre that is not a pair broke the map on every launch.
         *
         * Expected behaviour: a stored camera that is not finite numbers and an
         * in-range centre reads as no saved camera, and a page builder handed a
         * non-number writes its default instead.
         */

        describe('jsNumber', () => {
          it('writes a finite number as itself', () => {
            expect(jsNumber(12.5, 0)).toBe('12.5');
            expect(jsNumber(-3, 0)).toBe('-3');
          });

          it('writes the fallback for anything else', () => {
            expect(jsNumber(HOSTILE, 12)).toBe('12');
            expect(jsNumber(NaN, 0)).toBe('0');
            expect(jsNumber(Infinity, 0)).toBe('0');
            expect(jsNumber(undefined, null)).toBe('null');
            expect(jsNumber(null, 2)).toBe('2');
          });
        });

        describe('a camera number written into the regional map page', () => {
          it('keeps a hostile zoom, bearing and pitch out of the script', () => {
            const html = buildMapSurfaceHtml(
              surfaceConfig({ center: [7, 46], zoom: HOSTILE, bearing: HOSTILE, pitch: HOSTILE })
            );

            expect(html).not.toContain('__injected');
            expect(html).toContain('options.zoom = 12;');
            expect(html).toContain('bearing: 0,');
            expect(html).toContain('pitch: 0,');
          });

          it('keeps a hostile max zoom out of the script', () => {
            const html = buildMapSurfaceHtml(
              surfaceConfig({ center: [7, 46], zoom: 10, maxZoom: HOSTILE })
            );

            expect(html).not.toContain('__injected');
            expect(html).toContain('var _maxZoom = null;');
          });

          it('writes a valid camera through unchanged', () => {
            const html = buildMapSurfaceHtml(
              surfaceConfig({ center: [7, 46], zoom: 9.5, bearing: 30, pitch: 45, maxZoom: 16 })
            );

            expect(html).toContain('options.zoom = 9.5;');
            expect(html).toContain('bearing: 30,');
            expect(html).toContain('pitch: 45,');
            expect(html).toContain('var _maxZoom = 16;');
          });
        });

        describe('a page built from bounds', () => {
          it('opens at the asked bearing and pitch', () => {
            const html = buildMapSurfaceHtml(
              surfaceConfig({
                bounds: { sw: [7, 46], ne: [8, 47] },
                bearing: 126,
                pitch: 40,
              })
            );
            expect(html).toContain(
              'options.fitBoundsOptions = { padding: _fitPadding, bearing: 126, pitch: 40 };'
            );
          });
        });

        describe('the saved regional camera', () => {
          const STORAGE_KEY = '@map_camera_state';

          function freshModule(stored: string) {
            jest.resetModules();
            const { getEngine } = require('@/shared/native/engine');
            (getEngine as jest.Mock).mockReturnValue({
              getSetting: jest.fn((key: string) => (key === STORAGE_KEY ? stored : undefined)),
              setSetting: jest.fn(),
              deleteSetting: jest.fn(),
            });
            return require('@/features/maps/lib/storage/mapCameraState');
          }

          it.each([
            ['a null centre and a string zoom', { center: [null, null], zoom: 'x' }],
            ['a string zoom', { center: [7, 46], zoom: '1;evil()//' }],
            ['a centre of one number', { center: [7], zoom: 10 }],
            ['a centre of three numbers', { center: [7, 46, 0], zoom: 10 }],
            ['a latitude past the pole', { center: [7, 91], zoom: 10 }],
            ['a longitude past the antimeridian', { center: [181, 46], zoom: 10 }],
            ['no zoom', { center: [7, 46] }],
            ['an array', [7, 46]],
            ['a number', 5],
          ])('reads null from %s', (_name, value) => {
            const mod = freshModule(JSON.stringify(value));

            expect(mod.getMapCameraState()).toBeNull();
          });

          it('reads null from a malformed value through the async load too', async () => {
            const mod = freshModule(JSON.stringify({ center: [7, 46], zoom: '1;evil()//' }));
            await mod.reloadMapCameraState();
            (require('@/shared/native/engine').getEngine as jest.Mock).mockReturnValue(null);

            expect(mod.getMapCameraState()).toBeNull();
          });

          it('reads a camera on the boundary of the coordinate range', () => {
            const edge = { center: [-180, 90], zoom: 0 };
            const mod = freshModule(JSON.stringify(edge));

            expect(mod.getMapCameraState()).toEqual(edge);
          });
        });

        describe('the saved 3D cameras', () => {
          const STORAGE_KEY = '@terrain_camera_overrides';
          const GOOD = { center: [7, 46], zoom: 12, bearing: 90, pitch: 60 };

          async function loadFrom(stored: unknown) {
            jest.resetModules();
            jest.doMock('@/shared/storage', () => ({
              getSetting: jest.fn((key: string) =>
                Promise.resolve(key === STORAGE_KEY ? JSON.stringify(stored) : null)
              ),
              setSetting: jest.fn(() => Promise.resolve()),
              removeSetting: jest.fn(() => Promise.resolve()),
            }));
            jest.doMock('@/features/maps/lib/storage/terrainPreviewCache', () => ({
              deleteTerrainPreviewsForActivity: jest.fn(() => Promise.resolve()),
            }));
            const mod = require('@/features/maps/lib/storage/terrainCameraOverrides');
            await mod.initCameraOverrides();
            return mod;
          }

          afterEach(() => {
            jest.dontMock('@/shared/storage');
            jest.dontMock('@/features/maps/lib/storage/terrainPreviewCache');
          });

          it('drops an entry whose zoom is not a finite number and keeps the rest', async () => {
            const mod = await loadFrom({
              kept: GOOD,
              hostile: { ...GOOD, zoom: '1;evil()//' },
            });

            expect(mod.getCameraOverride('kept')).toEqual(GOOD);
            expect(mod.getCameraOverride('hostile')).toBeUndefined();
          });

          it.each([
            ['a string bearing', { ...GOOD, bearing: '0;evil()' }],
            ['no pitch', { center: [7, 46], zoom: 12, bearing: 0 }],
            ['a centre that is not a pair', { ...GOOD, center: [7] }],
            ['a null entry', null],
          ])('drops an entry with %s', async (_name, entry) => {
            const mod = await loadFrom({ bad: entry });

            expect(mod.getCameraOverride('bad')).toBeUndefined();
            expect(mod.getCameraOverridesSnapshot().size).toBe(0);
          });

          it('loads nothing from a stored value that is not an object of cameras', async () => {
            const mod = await loadFrom([GOOD]);

            expect(mod.getCameraOverridesSnapshot().size).toBe(0);
          });
        });
      });

      describe('growingLineRedraw', () => {
        beforeAll(() => {
          useVariant('veloqrs', 1);
          useVariant('@/shared/native/engine', 1);
        });

        /**
         * Scenario: a recording ships each GPS fix to the page as a one-point append,
         * and the page pushed it onto the cached line and handed the whole line to
         * MapLibre's `setData`, which copies it to the worker and re-tiles it. At one
         * fix a second, a two-hour ride copied about 26 million points by its end.
         *
         * Expected behaviour: the page keeps every point in its cached line at once,
         * but redraws a growing line at most once per redraw window. The first point
         * after a quiet window draws at once, the rest are coalesced into one redraw at
         * the window's end, and that redraw carries every point appended so far.
         */

        describe('the page redraws a growing line at most once per window', () => {
          beforeEach(() => {
            jest.useFakeTimers();
          });

          afterEach(() => {
            jest.useRealTimers();
          });

          it('redraws a hundred one-second fixes a handful of times, not a hundred', () => {
            const page = loadedPage(2);

            for (let i = 0; i < 100; i++) {
              page.run(buildApplyScript({ appends: { [ROUTE]: [fix()] } }));
              jest.advanceTimersByTime(1000);
            }
            jest.advanceTimersByTime(GROWING_LINE_REDRAW_MS);

            const drawn = page.drawn(ROUTE);
            expect(drawn.length).toBeLessThanOrEqual(
              Math.ceil(100_000 / GROWING_LINE_REDRAW_MS) + 1
            );
            expect(drawn.length).toBeGreaterThan(1);
            expect(drawn[drawn.length - 1]).toBe(102);
          });

          it('draws the first fix after a quiet window at once', () => {
            const page = loadedPage(2);

            page.run(buildApplyScript({ appends: { [ROUTE]: [fix()] } }));

            expect(page.drawn(ROUTE)).toEqual([3]);
          });

          it('coalesces a burst into one redraw at the end of the window', () => {
            const page = loadedPage(2);

            for (let i = 0; i < 50; i++) {
              page.run(buildApplyScript({ appends: { [ROUTE]: [fix()] } }));
            }
            expect(page.drawn(ROUTE)).toEqual([3]);

            jest.advanceTimersByTime(GROWING_LINE_REDRAW_MS - 1);
            expect(page.drawn(ROUTE)).toEqual([3]);

            jest.advanceTimersByTime(1);
            expect(page.drawn(ROUTE)).toEqual([3, 52]);

            jest.advanceTimersByTime(GROWING_LINE_REDRAW_MS * 3);
            expect(page.drawn(ROUTE)).toEqual([3, 52]);
          });

          it('keeps every point in the cached line before it is drawn, so a style swap replays them', () => {
            const page = loadedPage(2);

            for (let i = 0; i < 10; i++) {
              page.run(buildApplyScript({ appends: { [ROUTE]: [fix()] } }));
            }
            expect(page.drawn(ROUTE)).toEqual([3]);
            page.run('window._veloq.rehydrate();');

            expect(page.sources[ROUTE].added.features[0].geometry.coordinates).toHaveLength(12);
            jest.advanceTimersByTime(GROWING_LINE_REDRAW_MS * 2);
            expect(page.drawn(ROUTE).every((count) => count === 12)).toBe(true);
          });

          it('keeps a point appended while the style has wiped the source, so the rehydrate carries it', () => {
            const page = loadedPage(2);

            delete page.sources[ROUTE];
            page.run(buildApplyScript({ appends: { [ROUTE]: [fix()] } }));
            page.run('window._veloq.rehydrate();');

            expect(page.sources[ROUTE].added.features[0].geometry.coordinates).toHaveLength(3);
          });

          it('drops a pending redraw once the line is sent whole', () => {
            const page = loadedPage(2);

            page.run(buildApplyScript({ appends: { [ROUTE]: [fix()] } }));
            page.run(buildApplyScript({ appends: { [ROUTE]: [fix()] } }));
            page.run(buildApplyScript({ sources: { [ROUTE]: line(5) } }));
            jest.advanceTimersByTime(GROWING_LINE_REDRAW_MS * 2);

            expect(page.drawn(ROUTE)).toEqual([3, 5]);
          });

          it('does nothing when the line is removed with a redraw pending', () => {
            const page = loadedPage(2);

            page.run(buildApplyScript({ appends: { [ROUTE]: [fix()] } }));
            page.run(buildApplyScript({ appends: { [ROUTE]: [fix()] } }));
            const removed = page.sources[ROUTE];
            page.run(buildApplyScript({ sources: { [ROUTE]: null } }));
            jest.advanceTimersByTime(GROWING_LINE_REDRAW_MS * 2);

            expect(page.sources[ROUTE]).toBeUndefined();
            expect(removed.setData).toHaveBeenCalledTimes(1);
          });

          it('reports an append for a line the page does not hold, rather than dropping it silently', () => {
            const posted: string[] = [];
            const page = runPage(posted);
            page.fire('load');

            page.run(buildApplyScript({ appends: { missing: [fix()] } }));

            const messages = posted.map((m) => String(JSON.parse(m).message));
            expect(messages.some((m) => m.includes('append missing'))).toBe(true);
          });

          vaultIt('redraws each growing line on its own window', () => {
            const page = loadedPage(2);
            page.run(buildApplyScript({ sources: { other: line(4) } }));

            page.run(buildApplyScript({ appends: { [ROUTE]: [fix()] } }));
            page.run(buildApplyScript({ appends: { other: [fix()] } }));

            expect(page.drawn(ROUTE)).toEqual([3]);
            expect(page.drawn('other')).toEqual([5]);
          });
        });

        describe('section tap hit box', () => {
          /**
           * Scenario: a section on the global map is drawn as a dashed stroke 1.2 px wide
           * at zoom 6 and 2.4 at zoom 14, a third of its length gap, and the page
           * hit-tested a tap against the single pixel under the finger. A finger covers
           * about 30 px. Most taps missed and ran the empty-space branch, which closes
           * whatever was open.
           *
           * Expected behaviour: the tap is tested against a box around the point, so a
           * line a few pixels away is hit. The layer precedence is untouched, and
           * sections sit last in it, so a box cannot steal a tap from a marker.
           */

          type Geometry = [number, number] | [[number, number], [number, number]];

          interface Fired {
            fire: (event: string, payload?: unknown) => void;
          }

          function extractPageScript(html: string): string {
            const blocks = [
              ...html.matchAll(
                /<script(?![^>]*\bsrc=)(?![^>]*maplibre-gl)[^>]*>([\s\S]*?)<\/script>/g
              ),
            ];
            expect(blocks.length).toBe(1);
            return blocks[0][1];
          }

          function config(): MapSurfaceHtmlConfig {
            return {
              style: 'light',
              camera: { center: [7.448, 46.949], zoom: 12 },
              interaction: { scroll: true, zoom: true, rotate: true, pitch: false },
              devicePixelRatio: 2,
              reduceMotion: false,
              regionChangeThrottleMs: 100,
            };
          }

          type Hit = {
            layer: { id: string };
            properties: Record<string, unknown>;
            geometry: unknown;
          };

          const SECTION_HIT: Hit = {
            layer: { id: 'sections-line' },
            properties: { id: 's1' },
            geometry: null,
          };

          /** Runs the page and hands back the map, what it posted, and what it queried. */
          function runPage(
            hits: Hit[] = [SECTION_HIT],
            interactiveLayers: string[] = ['sections-line']
          ) {
            const posted: Record<string, unknown>[] = [];
            const queried: Geometry[] = [];
            const touch: Record<string, (event: unknown) => void> = {};
            let map: Fired | null = null;

            const makeMap = (): Fired => {
              const handlers: Record<string, ((payload?: unknown) => void)[]> = {};
              const register = (event: string, fn: (payload?: unknown) => void) => {
                (handlers[event] ??= []).push(fn);
              };
              return {
                fire: (event: string, payload?: unknown) =>
                  (handlers[event] ?? []).forEach((fn) => fn(payload)),
                on: register,
                once: register,
                off: jest.fn(),
                addSource: jest.fn(),
                addLayer: jest.fn(),
                getSource: jest.fn(() => undefined),
                getLayer: jest.fn(() => ({})),
                // MapLibre returns only features on the layers it was asked about.
                queryRenderedFeatures: (geometry: Geometry, options?: { layers?: string[] }) => {
                  queried.push(geometry);
                  const asked = options?.layers;
                  return asked ? hits.filter((hit) => asked.includes(hit.layer.id)) : hits;
                },
                resize: jest.fn(),
                getCanvas: () => ({ style: {} }),
                getCanvasContainer: () => ({
                  addEventListener: (name: string, fn: (event: unknown) => void) => {
                    touch[name] = fn;
                  },
                  getBoundingClientRect: () => ({ left: 0, top: 0 }),
                  style: {},
                }),
                unproject: () => ({ lng: 6.6, lat: 46.5 }),
                getCenter: () => ({ lng: 7.448, lat: 46.949 }),
                getZoom: () => 12,
                getBearing: () => 0,
                getPitch: () => 0,
                getBounds: () => ({
                  toArray: () => [
                    [7.4, 46.9],
                    [7.5, 47],
                  ],
                }),
                touchZoomRotate: {
                  disableRotation: jest.fn(),
                  enable: jest.fn(),
                  disable: jest.fn(),
                },
                dragRotate: { disable: jest.fn(), enable: jest.fn() },
                fitBounds: jest.fn(),
                easeTo: jest.fn(),
                setStyle: jest.fn(),
              } as unknown as Fired;
            };

            const sandbox: Record<string, unknown> = {
              JSON,
              Math,
              Date,
              String,
              Number,
              Array,
              Object,
              Promise,
              Error,
              console: { log: () => {}, warn: () => {} },
              setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
              clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
              setInterval: (fn: () => void, ms?: number) => setInterval(fn, ms),
              clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id),
              requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
              fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
              caches: {
                open: () =>
                  Promise.resolve({
                    match: () => Promise.resolve(undefined),
                    put: () => {},
                    keys: () => Promise.resolve([]),
                    delete: () => {},
                  }),
              },
              URL: { createObjectURL: () => 'blob:stub', revokeObjectURL: () => {} },
              Image: function Image(this: Record<string, unknown>) {
                this.src = '';
              },
              document: { getElementById: () => ({ addEventListener: () => {}, style: {} }) },
              addEventListener: () => {},
            };
            sandbox.window = sandbox;
            sandbox.self = sandbox;
            sandbox.ReactNativeWebView = {
              postMessage: (raw: string) => posted.push(JSON.parse(raw) as Record<string, unknown>),
            };
            sandbox.maplibregl = {
              addProtocol: () => {},
              Map: function MapCtor(this: unknown) {
                map = makeMap();
                return map;
              },
            };

            vm.runInNewContext(extractPageScript(buildMapSurfaceHtml(config())), sandbox);
            // The page registers its map handlers once the style is up.
            (map as unknown as Fired).fire('load');
            const veloq = sandbox._veloq as { interactiveLayers?: string[] };
            veloq.interactiveLayers = interactiveLayers;
            return { posted, queried, touch, map: map as unknown as Fired };
          }

          describe('the page hit-tests a tap against a box', () => {
            it('queries a box around the point rather than the pixel under the finger', () => {
              const { queried, map } = runPage();

              map.fire('click', { point: { x: 100, y: 200 }, lngLat: { lng: 7.4, lat: 46.9 } });

              expect(queried).toHaveLength(1);
              const r = SURFACE_HIT_TEST_RADIUS_PX;
              expect(queried[0]).toEqual([
                [100 - r, 200 - r],
                [100 + r, 200 + r],
              ]);
            });

            vaultIt('uses a radius a finger can miss by, not a pixel', () => {
              expect(SURFACE_HIT_TEST_RADIUS_PX).toBeGreaterThanOrEqual(8);
              expect(SURFACE_HIT_TEST_RADIUS_PX).toBeLessThanOrEqual(20);
            });

            it('still reports the feature it found', () => {
              const { posted, map } = runPage();

              map.fire('click', { point: { x: 100, y: 200 }, lngLat: { lng: 7.4, lat: 46.9 } });

              const press = posted.find((m) => m.type === 'mapClick');
              expect((press?.feature as { layerId?: string } | null)?.layerId).toBe(
                'sections-line'
              );
            });
          });

          describe('the page reports every hit in the layer that won the tap', () => {
            const point = (id: string, lng: number): Hit => ({
              layer: { id: 'unclustered-point' },
              properties: { id, color: '#3B82F6' },
              geometry: { type: 'Point', coordinates: [lng, 46.5] },
            });

            it('hands back three stacked start points, not only the first', () => {
              const { posted, map } = runPage(
                [SECTION_HIT, point('a1', 6.6), point('a2', 6.6), point('a3', 6.6)],
                ['unclustered-point', 'sections-line']
              );

              map.fire('click', { point: { x: 100, y: 200 }, lngLat: { lng: 6.6, lat: 46.5 } });

              const press = posted.find((m) => m.type === 'mapClick') as {
                feature: { layerId: string; properties: { id: string } };
                features: { layerId: string; properties: { id: string } }[];
              };
              expect(press.feature.layerId).toBe('unclustered-point');
              expect(press.features.map((f) => f.properties.id)).toEqual(['a1', 'a2', 'a3']);
              expect(press.features.every((f) => f.layerId === 'unclustered-point')).toBe(true);
            });

            it('puts the winning feature first', () => {
              const { posted, map } = runPage(
                [point('a1', 6.6), SECTION_HIT],
                ['sections-line', 'unclustered-point']
              );

              map.fire('click', { point: { x: 100, y: 200 }, lngLat: { lng: 6.6, lat: 46.5 } });

              const press = posted.find((m) => m.type === 'mapClick') as {
                feature: { layerId: string };
                features: { layerId: string }[];
              };
              expect(press.feature.layerId).toBe('sections-line');
              expect(press.features.map((f) => f.layerId)).toEqual(['sections-line']);
            });

            it('reports no features for a tap on empty ground', () => {
              const { posted, map } = runPage([], ['unclustered-point']);

              map.fire('click', { point: { x: 100, y: 200 }, lngLat: { lng: 6.6, lat: 46.5 } });

              const press = posted.find((m) => m.type === 'mapClick') as {
                feature: unknown;
                features: unknown[];
              };
              expect(press.feature).toBeNull();
              expect(press.features).toEqual([]);
            });
          });

          describe('a held touch on the map offers no gesture', () => {
            afterEach(() => jest.useRealTimers());

            vaultIt('posts nothing however long the finger stays down', () => {
              jest.useFakeTimers();
              const { posted, touch } = runPage([SECTION_HIT], ['sections-line']);

              touch.touchstart?.({ touches: [{ clientX: 100, clientY: 200 }] });
              jest.advanceTimersByTime(5000);

              expect(posted.map((m) => m.type)).not.toContain('mapLongPress');
              expect(Object.keys(touch)).toEqual([]);
            });
          });

          describe('a route line on the global map takes a tap', () => {
            const ROUTE_HIT: Hit = {
              layer: { id: 'routes-line' },
              properties: { id: 'loop-7', number: 7 },
              geometry: null,
            };
            const START: Hit = {
              layer: { id: 'unclustered-point' },
              properties: { id: 'a1' },
              geometry: { type: 'Point', coordinates: [6.6, 46.5] },
            };

            const pressOn = (hits: Hit[]) => {
              const { posted, map } = runPage(hits, [...REGIONAL_INTERACTIVE_LAYERS]);
              map.fire('click', { point: { x: 100, y: 200 }, lngLat: { lng: 6.6, lat: 46.5 } });
              return posted.find((m) => m.type === 'mapClick') as {
                feature: { layerId: string; properties: { id: string } } | null;
              };
            };

            it('reports the route under the finger', () => {
              const press = pressOn([ROUTE_HIT]);
              expect(press.feature?.layerId).toBe('routes-line');
              expect(press.feature?.properties.id).toBe('loop-7');
            });

            it('leaves the tap to a section drawn over the route', () => {
              expect(pressOn([ROUTE_HIT, SECTION_HIT]).feature?.layerId).toBe('sections-line');
            });

            it('leaves the tap to an activity start on the route', () => {
              expect(pressOn([ROUTE_HIT, START]).feature?.layerId).toBe('unclustered-point');
            });
          });
        });
      });

      describe('map-surface-load-watchdog', () => {
        beforeAll(() => {
          useVariant('veloqrs', 1);
          useVariant('@/shared/native/engine', 1);
        });

        /**
         * Scenario: every 2D surface is MapLibre GL JS. If the renderer never
         * defines itself the page script throws before it can build a map, and the
         * surface is a blank rectangle with nothing to say for itself.
         *
         * Expected behaviour: the page reports its own failure. The watchdog is armed
         * before anything touches `maplibregl`, so a missing renderer, a throwing
         * constructor and a style that never loads all end in `mapFailed`. A load that
         * lands after the watchdog fired still posts `mapReady`, so the surface
         * recovers rather than staying stuck.
         */

        /**
         * Runs the page script in a sandbox. `withMapLibre: false` models the renderer
         * bundle never arriving, which is the case the watchdog exists for.
         */

        /** Console bridge traffic shares the channel, so only lifecycle posts count. */

        describe('2D map surface load watchdog', () => {
          beforeEach(() => {
            jest.useFakeTimers();
          });

          afterEach(() => {
            jest.useRealTimers();
          });

          it('posts mapReady once the style loads, and never mapFailed', () => {
            const { posted, map } = runPageMapSurfaceLoadWatchdog();

            expect(map).not.toBeNull();
            map!.fire('load');
            jest.advanceTimersByTime(MAP_SURFACE_READY_TIMEOUT_MS * 2);

            expect(typesOf(posted)).toContain('mapReady');
            expect(typesOf(posted)).not.toContain('mapFailed');
          });

          it('posts mapFailed when the renderer never defined itself', () => {
            const { posted } = runPageMapSurfaceLoadWatchdog({ withMapLibre: false });
            jest.advanceTimersByTime(MAP_SURFACE_READY_TIMEOUT_MS * 2);

            expect(typesOf(posted)).toContain('mapFailed');
            expect(typesOf(posted)).not.toContain('mapReady');
          });

          it('posts mapFailed when the map constructor throws', () => {
            const { posted } = runPageMapSurfaceLoadWatchdog({
              mapFactory: () => {
                throw new Error('WebGL context creation failed');
              },
            });
            jest.advanceTimersByTime(MAP_SURFACE_READY_TIMEOUT_MS * 2);

            expect(typesOf(posted)).toContain('mapFailed');
          });

          it('posts mapFailed when the style never fires load', () => {
            const { posted, map } = runPageMapSurfaceLoadWatchdog();

            expect(map).not.toBeNull();
            expect(typesOf(posted)).not.toContain('mapFailed');
            jest.advanceTimersByTime(MAP_SURFACE_READY_TIMEOUT_MS);

            expect(typesOf(posted)).toContain('mapFailed');
          });

          it('posts mapReady for a load that lands after the watchdog fired', () => {
            const { posted, map } = runPageMapSurfaceLoadWatchdog();

            jest.advanceTimersByTime(MAP_SURFACE_READY_TIMEOUT_MS);
            expect(typesOf(posted)).toEqual(['mapFailed']);

            map!.fire('load');

            expect(typesOf(posted)).toEqual(['mapFailed', 'mapReady']);
          });

          it('posts mapFailed once, however many page errors arrive', () => {
            const { posted, errorListeners } = runPageMapSurfaceLoadWatchdog({
              withMapLibre: false,
            });
            errorListeners.forEach((fn) => fn({ message: 'second failure' }));
            jest.advanceTimersByTime(MAP_SURFACE_READY_TIMEOUT_MS * 2);

            expect(posted.filter((m) => m.type === 'mapFailed')).toHaveLength(1);
          });

          vaultIt('carries the reason it failed', () => {
            const { posted } = runPageMapSurfaceLoadWatchdog({ withMapLibre: false });

            const failure = posted.find((m) => m.type === 'mapFailed');
            expect(typeof failure?.reason).toBe('string');
            expect((failure?.reason as string).length).toBeGreaterThan(0);
          });

          vaultIt('asks the listener to warm its tile host when a pan starts', () => {
            const page = runPageMapSurfaceLoadWatchdog();
            const fetch = jest.fn(() => Promise.resolve({ ok: true }));
            page.window.fetch = fetch;

            page.map!.fire('movestart');

            expect(fetch.mock.calls).toEqual([
              ['http://127.0.0.1:41001/tok/streets/warm', { cache: 'no-store' }],
            ]);
          });
        });
      });

      describe('map-surface-opening-fit', () => {
        beforeAll(() => {
          useVariant('veloqrs', 1);
          useVariant('@/shared/native/engine', 1);
        });

        /**
         * Scenario: a surface page builds its map while its WebView has no size yet, as a slotted page
         * does before the host lays it out. MapLibre cannot fit bounds into a 0 by 0 container.
         *
         * Expected behaviour: the opening fit is made once the container first has a size, so the route
         * sits in the part of the map the sheet leaves visible rather than at world zoom.
         */

        describe('opening fit of a surface built before it has a size', () => {
          it('fits the padded bounds when the container first has a size', () => {
            const { calls, resize } = runPageMapSurfaceOpeningFit(
              { bounds: BOUNDS, padding: PADDING, padCamera: true },
              EMPTY
            );
            expect(sized(calls)).toHaveLength(0);

            resize({ clientWidth: 360, clientHeight: 800 });

            expect(sized(calls).length).toBeGreaterThan(0);
          });

          it('fits an unpadded camera with fitBounds when the container first has a size', () => {
            const { calls, resize } = runPageMapSurfaceOpeningFit(
              { bounds: BOUNDS, padding: 40 },
              EMPTY
            );
            const before = calls.fitBounds.length;

            resize({ clientWidth: 360, clientHeight: 800 });

            expect(calls.fitBounds.length).toBe(before + 1);
          });

          vaultIt('does not fit on a resize that leaves the container empty', () => {
            const { calls, resize } = runPageMapSurfaceOpeningFit(
              { bounds: BOUNDS, padding: PADDING, padCamera: true },
              EMPTY
            );

            resize({ clientWidth: 360, clientHeight: 0 });

            expect(sized(calls)).toHaveLength(0);
          });

          it('fits only once, so a later resize does not undo the athlete moving the map', () => {
            const { calls, resize } = runPageMapSurfaceOpeningFit(
              { bounds: BOUNDS, padding: PADDING, padCamera: true },
              EMPTY
            );
            resize({ clientWidth: 360, clientHeight: 800 });
            const afterFirst = sized(calls).length;

            resize({ clientWidth: 360, clientHeight: 700 });

            expect(sized(calls)).toHaveLength(afterFirst);
          });

          vaultIt('adds no extra fit when the container already had a size at build', () => {
            const { calls, resize } = runPageMapSurfaceOpeningFit(
              { bounds: BOUNDS, padding: PADDING, padCamera: true },
              { clientWidth: 360, clientHeight: 800 }
            );
            const before = calls.cameraForBounds;

            resize({ clientWidth: 360, clientHeight: 700 });

            expect(calls.cameraForBounds).toBe(before);
          });
        });
      });

      describe('mapCameraReduceMotion', () => {
        beforeAll(() => {
          useVariant('veloqrs', 1);
          useVariant('@/shared/native/engine', 1);
        });

        /**
         * Scenario: the system reduce-motion setting is turned on while a map page is
         * open. The WebView reads its own copy of the setting only at process start, so
         * the page has to be told, and every camera move the app scripts has to read
         * what it was told when it runs rather than a duration baked in at build time.
         *
         * Expected behaviour: with `window._veloqReduceMotion` set, every scripted
         * camera move lands at once; with it clear, the move eases over the duration
         * the caller asked for. A page built with reduce motion on hands MapLibre its
         * `reduceMotion` option, so its own easing jumps from the first frame.
         */

        /** The duration a move actually runs for. A jump runs for none. */

        describe('scripted camera moves follow the live reduce-motion setting', () => {
          it.each(SCRIPTS)('$name lands at once with reduce motion on', ({ script }) => {
            const moves = runInjected(script, true);
            expect(durationOf(moves[moves.length - 1])).toBe(0);
          });

          it.each(SCRIPTS)(
            '$name eases over its duration with reduce motion off',
            ({ script, duration }) => {
              const moves = runInjected(script, false);
              expect(durationOf(moves[moves.length - 1])).toBe(duration);
            }
          );

          vaultIt('follows a change made after the script was built', () => {
            const script = buildFitBoundsScript(BOUNDSMapCameraReduceMotion, 40, 400);
            expect(durationOf(runInjected(script, false)[0])).toBe(400);
            expect(durationOf(runInjected(script, true)[0])).toBe(0);
          });

          it('never marks a move essential, which would override the reduced-motion jump', () => {
            for (const { script } of SCRIPTS) {
              for (const move of runInjected(script, false)) {
                expect(move.options.essential).toBeUndefined();
              }
            }
          });
        });

        /** Runs a page up to the map constructor and returns what it was given. */

        describe('a map page starts from the reduce-motion setting it was built with', () => {
          it('hands MapLibre the setting and keeps its own copy', () => {
            const build = (on: boolean) =>
              buildMapSurfaceHtml(surfaceConfigMapCameraReduceMotion(on));
            const on = mapOptionsOf(build(true));
            expect(on.options?.reduceMotion).toBe(true);
            expect(on.pageFlag).toBe(true);

            const off = mapOptionsOf(build(false));
            expect(off.options?.reduceMotion).toBe(false);
            expect(off.pageFlag).toBe(false);
          });
        });

        describe('map tilt limit', () => {
          it('stops the tilt before the track can leave the view', () => {
            expect(
              mapOptionsOf(buildMapSurfaceHtml(surfaceConfigMapCameraReduceMotion(false))).options
                ?.maxPitch
            ).toBe(MAX_MAP_PITCH);
            expect(MAX_MAP_PITCH).toBeLessThan(72);
          });
        });
      });
    });

    describe('mapSurfaceScripts', () => {
      beforeAll(() => {
        useVariant('veloqrs', 1);
        useVariant('@/shared/native/engine', 1);
      });

      /**
       * Scenario: a route's line is coloured by a gradient while an attempt is
       * selected, and the athlete clears the selection. The next layer spec for the
       * same id carries `line-color` and no `line-gradient`. Separately, a symbol
       * layer loses its `icon-rotate`, and a line loses the `minzoom` it was
       * narrowed to.
       *
       * Expected behaviour: each key the new spec drops is cleared on the existing
       * layer, so MapLibre draws the colour the new spec asks for and not the old
       * gradient. A layout key is cleared with undefined, a paint key with null, and
       * a dropped minzoom or filter returns the layer to its full range.
       */

      describe('a layer spec that drops a key clears it on the existing layer', () => {
        it('clears the paint key the next spec drops and sets the one it adds', () => {
          const { map, show } = runPageMapSurfaceScripts();
          show([banded]);
          map.setPaintProperty.mockClear();

          show([plain]);

          expect(map.setPaintProperty).toHaveBeenCalledWith('route-line', 'line-gradient', null);
          expect(map.setPaintProperty).toHaveBeenCalledWith('route-line', 'line-color', '#ff0000');
          expect(map.setPaintProperty).not.toHaveBeenCalledWith(
            'route-line',
            'line-width',
            expect.anything()
          );
        });

        it('restores the gradient when the selection returns', () => {
          const { map, show } = runPageMapSurfaceScripts();
          show([plain]);
          show([banded]);
          map.setPaintProperty.mockClear();

          show([plain]);
          show([banded]);

          expect(map.setPaintProperty).toHaveBeenCalledWith(
            'route-line',
            'line-gradient',
            GRADIENT
          );
          expect(map.setPaintProperty).toHaveBeenCalledWith('route-line', 'line-color', null);
        });

        vaultIt('clears a layout key the next spec drops with undefined', () => {
          const { map, show } = runPageMapSurfaceScripts();
          const rotated: MapLayerSpec = {
            id: 'pins',
            type: 'symbol',
            source: 'route',
            layout: { 'icon-rotate': 30, 'icon-image': 'pin' },
          };
          const upright: MapLayerSpec = {
            id: 'pins',
            type: 'symbol',
            source: 'route',
            layout: { 'icon-image': 'pin' },
          };
          show([rotated]);
          map.setLayoutProperty.mockClear();

          show([upright]);

          expect(map.setLayoutProperty).toHaveBeenCalledWith('pins', 'icon-rotate', undefined);
          expect(map.setLayoutProperty).not.toHaveBeenCalledWith(
            'pins',
            'icon-image',
            expect.anything()
          );
        });

        it('returns the layer to its full zoom range when the next spec drops minzoom', () => {
          const { map, show } = runPageMapSurfaceScripts();
          show([banded]);
          map.setLayerZoomRange.mockClear();

          show([plain]);

          expect(map.setLayerZoomRange).toHaveBeenCalledWith('route-line', 0, 24);
        });

        it('applies a minzoom the next spec adds', () => {
          const { map, show } = runPageMapSurfaceScripts();
          show([plain]);
          map.setLayerZoomRange.mockClear();

          show([banded]);

          expect(map.setLayerZoomRange).toHaveBeenCalledWith('route-line', 10, 24);
        });

        it('clears the filter the next spec drops', () => {
          const { map, show } = runPageMapSurfaceScripts();
          show([banded]);
          map.setFilter.mockClear();

          show([plain]);

          expect(map.setFilter).toHaveBeenCalledWith('route-line', null);
        });

        vaultIt('touches nothing when the second call repeats the same spec', () => {
          const { map, show } = runPageMapSurfaceScripts();
          show([banded]);
          show([banded]);
          map.setPaintProperty.mockClear();
          map.setLayoutProperty.mockClear();
          map.setLayerZoomRange.mockClear();
          map.setFilter.mockClear();

          show([banded]);

          expect(map.setPaintProperty).not.toHaveBeenCalled();
          expect(map.setLayoutProperty).not.toHaveBeenCalled();
          expect(map.setLayerZoomRange).not.toHaveBeenCalled();
          expect(map.setFilter).not.toHaveBeenCalled();
        });
      });

      /**
       * Scenario: a tap lands on a cluster and the native side asks the page for the
       * cluster's leaves or its expansion zoom. The bundled MapLibre answers both as
       * Promises and ignores any trailing callback argument.
       *
       * Expected behaviour: the page posts an answer for every request, the features
       * or zoom when the Promise resolves and the empty answer when it rejects, so
       * the caller awaiting it on the native side always settles.
       */

      /** A geojson source shaped like the bundled renderer's: Promises, no callbacks. */

      describe('the page answers cluster requests from a Promise-only source', () => {
        it('posts the leaves when the source resolves', async () => {
          const source = promiseSource('resolve');
          const { posted, veloq } = runPageMapSurfaceClusterAnswers(source);

          veloq.clusterLeaves('req_1', 'clusters', 7, 100, 0);
          await flush();

          expect(source.getClusterLeaves).toHaveBeenCalledWith(7, 100, 0);
          expect(posted).toEqual([
            {
              type: 'clusterLeaves',
              requestId: 'req_1',
              features: [{ properties: LEAF.properties, geometry: LEAF.geometry }],
            },
          ]);
        });

        vaultIt('posts no leaves when the source rejects', async () => {
          const { posted, veloq } = runPageMapSurfaceClusterAnswers(promiseSource('reject'));

          veloq.clusterLeaves('req_2', 'clusters', 7, 100, 0);
          await flush();

          expect(posted).toEqual([{ type: 'clusterLeaves', requestId: 'req_2', features: [] }]);
        });

        it('posts the expansion zoom when the source resolves', async () => {
          const source = promiseSource('resolve');
          const { posted, veloq } = runPageMapSurfaceClusterAnswers(source);

          veloq.clusterExpansionZoom('req_3', 'clusters', 7);
          await flush();

          expect(source.getClusterExpansionZoom).toHaveBeenCalledWith(7);
          expect(posted).toEqual([{ type: 'clusterExpansionZoom', requestId: 'req_3', zoom: 14 }]);
        });

        vaultIt('posts a null zoom when the source rejects', async () => {
          const { posted, veloq } = runPageMapSurfaceClusterAnswers(promiseSource('reject'));

          veloq.clusterExpansionZoom('req_4', 'clusters', 7);
          await flush();

          expect(posted).toEqual([
            { type: 'clusterExpansionZoom', requestId: 'req_4', zoom: null },
          ]);
        });

        vaultIt('posts the empty answers when the source is missing', async () => {
          const { posted, veloq } = runPageMapSurfaceClusterAnswers(undefined);

          veloq.clusterLeaves('req_5', 'clusters', 7, 100, 0);
          veloq.clusterExpansionZoom('req_6', 'clusters', 7);
          await flush();

          expect(posted).toEqual([
            { type: 'clusterLeaves', requestId: 'req_5', features: [] },
            { type: 'clusterExpansionZoom', requestId: 'req_6', zoom: null },
          ]);
        });
      });
    });
  });

  vaultDescribe('setCameraBounds', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/shared/native/engine', 1);
    });

    describe('buildSetCameraScript', () => {
      const bounds = { sw: [10, 20] as [number, number], ne: [11, 21] as [number, number] };

      it('fits a bounds camera with its padding and maxZoom', () => {
        const script = buildSetCameraScript({ bounds, padding: 24, maxZoom: 16 });
        expect(script).toContain('fitBounds([[10,20],[11,21]]');
        expect(script).toContain('maxZoom: 16');
        expect(script).toContain('padding: 24');
        expect(script).not.toContain('jumpTo');
      });

      it('animates a bounds camera for the given duration', () => {
        expect(buildSetCameraScript({ bounds }, 300)).toContain(
          'duration: (window._veloqReduceMotion ? 0 : 300)'
        );
      });

      it('keeps bearing and pitch in a bounds camera', () => {
        const flat = buildSetCameraScript({ bounds, bearing: 126, pitch: 55 });
        expect(flat).toContain('bearing: 126');
        expect(flat).toContain('pitch: 55');
        const padded = buildSetCameraScript({ bounds, bearing: 126, pitch: 55, padCamera: true });
        expect(padded).toMatch(/_veloqFitInset\([^\n]*bearing: 126/);
        expect(padded).toContain('jumpTo({ pitch: 55 })');
      });

      it('leaves bearing and pitch out of a bounds camera that names none', () => {
        const script = buildSetCameraScript({ bounds });
        expect(script).not.toContain('bearing');
        expect(script).not.toContain('pitch');
      });

      it('points the refit subject at a centre camera, so a shared map does not refit the last one', () => {
        const withSubject = buildSetCameraScript({
          center: [1, 2],
          zoom: 5,
          subjectBounds: bounds,
        });
        expect(withSubject).toContain('window._routeBounds = [[10,20],[11,21]]');
        expect(buildSetCameraScript({ center: [1, 2], zoom: 5 })).toContain(
          'window._routeBounds = null'
        );
      });

      it('sets the subject on a bounds camera that is not padded', () => {
        expect(buildSetCameraScript({ bounds })).toContain(
          'window._routeBounds = [[10,20],[11,21]]'
        );
      });

      it('still jumps for a centre and zoom camera', () => {
        const script = buildSetCameraScript({ center: [1, 2], zoom: 5 });
        expect(script).toContain('jumpTo');
        expect(script).not.toContain('fitBounds');
      });
    });
  });
});

describe('bundled-maplibre-renderer', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/engine', 1);
  });

  /**
   * Scenario: a map opens on a device with no radio and a cold WebView HTTP
   * cache. Every map in the app is a WebView, all three page builders share one
   * head, and up to five pages are alive at once, each holding its HTML string.
   *
   * Expected behaviour: the renderer ships in the app and is answered by the
   * platform interceptor on the page's own origin, so no page reaches the network
   * before it can draw, no page string carries a megabyte of renderer, and the
   * pinned version only moves in a commit.
   */

  describe('the bundled renderer', () => {
    vaultIt('is pinned, so a bump is a deliberate commit', () => {
      expect(MAPLIBRE_GL_VERSION).toBe('5.19.0');
    });

    vaultIt('is named by its version, so an immutable answer never outlives a bump', () => {
      expect(MAPLIBRE_GL_JS_FILE).toBe(`renderer/maplibre-gl-${MAPLIBRE_GL_VERSION}.js`);
      expect(MAPLIBRE_GL_CSS_FILE).toBe(`renderer/maplibre-gl-${MAPLIBRE_GL_VERSION}.css`);
    });
  });

  describe.each(pages)('%s', (_name, html) => {
    it('carries no copy of the renderer in the page string', () => {
      expect(html.length).toBeLessThan(150_000);
      expect(html).not.toContain('@license');
      expect(html).not.toContain('.maplibregl-map');
    });

    it('reaches no CDN for the renderer', () => {
      expect(html).not.toContain('unpkg.com');
      const sources = [...html.matchAll(/<script[^>]+\bsrc="([^"]+)"/gi)].map((m) => m[1]);
      expect(sources).toEqual([rendererUrl]);
      const links = [...html.matchAll(/<link[^>]+\bhref="([^"]+)"/gi)].map((m) => m[1]);
      expect(links).toEqual([stylesheetUrl]);
    });

    vaultIt('asks the page origin for the renderer and its stylesheet', () => {
      expect(html).toContain(`<script id="maplibre-gl" src="${rendererUrl}"></script>`);
      expect(html).toContain(`<link rel="stylesheet" href="${stylesheetUrl}">`);
    });

    it('loads the renderer before the first line that touches it', () => {
      expect(html.indexOf(rendererUrl)).toBeLessThan(html.indexOf('maplibregl.'));
    });

    it('loads the renderer as a blocking classic script, so the page scripts after it can use it', () => {
      const tag = /<script[^>]+\bsrc="[^"]+"[^>]*>/.exec(html)![0];
      expect(tag).not.toMatch(/\b(async|defer|type="module")\b/);
    });
  });

  describe('mapLibreHead', () => {
    it('is the one place the renderer is named', () => {
      expect(mapLibreHead()).toContain(rendererUrl);
      for (const [, html] of pages) {
        expect(html.split(rendererUrl).length - 1).toBe(1);
      }
    });

    vaultIt(
      'takes the page out of the tab order, including canvases the renderer adds later',
      () => {
        const head = mapLibreHead();
        expect(head).toContain('tabindex');
        expect(head).toContain('MutationObserver');
      }
    );
  });
});
