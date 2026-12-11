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

import vm from 'vm';
import {
  buildApplyScript,
  buildMapSurfaceHtml,
  SURFACE_HIT_TEST_RADIUS_PX,
} from '@/features/maps/lib/htmlBuilders/mapSurface';
import type {
  MapSourceSpec,
  MapSurfaceHtmlConfig,
} from '@/features/maps/lib/htmlBuilders/mapSurface';
import { GROWING_LINE_REDRAW_MS } from '@/features/maps/lib/mapBudgets';
import { REGIONAL_INTERACTIVE_LAYERS } from '@/features/maps/components/regional/regionalMapLayerSpecs';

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
    expect(drawn.length).toBeLessThanOrEqual(Math.ceil(100_000 / GROWING_LINE_REDRAW_MS) + 1);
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

  type Hit = { layer: { id: string }; properties: Record<string, unknown>; geometry: unknown };

  const SECTION_HIT: Hit = {
    layer: { id: 'sections-line' },
    properties: { id: 's1' },
    geometry: null,
  };

  /** Runs the page and hands back the map, what it posted, and what it queried. */
  function runPage(hits: Hit[] = [SECTION_HIT], interactiveLayers: string[] = ['sections-line']) {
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
        touchZoomRotate: { disableRotation: jest.fn(), enable: jest.fn(), disable: jest.fn() },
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
      expect((press?.feature as { layerId?: string } | null)?.layerId).toBe('sections-line');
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
