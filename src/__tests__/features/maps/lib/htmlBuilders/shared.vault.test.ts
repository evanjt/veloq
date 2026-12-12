import {
  visibleInsetScript,
  terrainReportScript,
  TILE_HOST_WARM_INTERVAL_MS,
  tileHostWarmScript,
} from '@/features/maps/lib/htmlBuilders/shared';
import vm from 'vm';

type Pt = [number, number];

interface Inset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const WIDTH = 1000;

const HEIGHT = 2000;

const NONE: Inset = { top: 0, right: 0, bottom: 0, left: 0 };

function makeMap(initial: { center: Pt; pitch: number }) {
  const state = { center: initial.center, pitch: initial.pitch, padding: NONE, zoom: 12 };
  const frameMiddle = (inset: Inset): Pt => [
    (inset.left + WIDTH - inset.right) / 2,
    (inset.top + HEIGHT - inset.bottom) / 2,
  ];
  const stretch = () => 1 / Math.cos((state.pitch * Math.PI) / 180);
  const map = {
    state,
    getContainer: () => ({ clientWidth: WIDTH, clientHeight: HEIGHT }),
    getCenter: () => state.center,
    getZoom: () => state.zoom,
    getBearing: () => 0,
    getPitch: () => state.pitch,
    unproject: ([x, y]: Pt): Pt => {
      const [mx, my] = frameMiddle(state.padding);
      const scale = 2 ** (state.zoom - 12);
      return [state.center[0] + (x - mx) / scale, state.center[1] + ((y - my) * stretch()) / scale];
    },
    project: ([gx, gy]: Pt) => {
      const [mx, my] = frameMiddle(state.padding);
      const scale = 2 ** (state.zoom - 12);
      return {
        x: mx + (gx - state.center[0]) * scale,
        y: my + ((gy - state.center[1]) * scale) / stretch(),
      };
    },
    cameraForBounds: (bounds: [Pt, Pt], options: { padding: Inset }) => {
      const middle: Pt = [(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2];
      const shift = (options.padding.top - options.padding.bottom) / 2;
      return { center: [middle[0], middle[1] - shift] as Pt, zoom: 12 };
    },
    once: () => undefined,
    jumpTo: (options: { center?: Pt; pitch?: number; padding?: Inset; zoom?: number }) => {
      if (options.center) state.center = options.center;
      if (options.zoom !== undefined) state.zoom = options.zoom;
      if (options.pitch !== undefined) state.pitch = options.pitch;
      if (options.padding) state.padding = options.padding;
    },
    easeTo: () => {
      throw new Error('a zero duration moves with jumpTo');
    },
  };
  return { map, frameMiddle };
}

interface InsetPage {
  _veloqFitInset: (bounds: [Pt, Pt], inset: Inset, duration: number) => void;
  _veloqSetInset: (inset: Inset, duration: number, from?: Inset) => void;
}

function loadPage(map: ReturnType<typeof makeMap>['map']): InsetPage {
  const page = { map } as unknown as InsetPage;
  new Function('window', visibleInsetScript())(page);
  return page;
}

type Handler = (event: Record<string, unknown>) => void;

function fakeMap() {
  const handlers: Record<string, Handler[]> = {};
  return {
    repaints: 0,
    triggerRepaint() {
      this.repaints++;
    },
    on(name: string, fn: Handler) {
      (handlers[name] ||= []).push(fn);
    },
    once(name: string, fn: Handler) {
      const wrapper: Handler = (event) => {
        handlers[name] = (handlers[name] || []).filter((h) => h !== wrapper);
        fn(event);
      };
      (handlers[name] ||= []).push(wrapper);
    },
    emit(name: string, event: Record<string, unknown> = {}) {
      [...(handlers[name] || [])].forEach((h) => h(event));
    },
  };
}

function loadReport() {
  const posted: Record<string, unknown>[] = [];
  const veloq: { terrain: unknown } = { terrain: {} };
  const win: Record<string, unknown> = {
    _veloq: veloq,
    _rn_log: () => {},
    ReactNativeWebView: { postMessage: (m: string) => posted.push(JSON.parse(m)) },
  };
  new Function('window', terrainReportScript())(win);
  return {
    posted,
    veloq,
    report: win._veloqTerrainReport as {
      cancel(): void;
      watch(map: unknown): void;
      reportOnceSettled(map: unknown): void;
    },
  };
}

const LISTENER = 'http://127.0.0.1';

interface FakeMap {
  on: (event: string, fn: () => void) => void;
  fire: (event: string) => void;
  getStyle: () => { sources: Record<string, unknown> };
}

function fakeMapTileHostWarm(sources: Record<string, unknown>): FakeMap {
  const handlers: Record<string, (() => void)[]> = {};
  return {
    on: (event, fn) => {
      (handlers[event] ??= []).push(fn);
    },
    fire: (event) => (handlers[event] ?? []).forEach((fn) => fn()),
    getStyle: () => ({ sources }),
  };
}

const SOURCES = {
  streets: {
    type: 'vector',
    tiles: [
      `${LISTENER}:41001/tok/streets/{z}/{x}/{y}.pbf`,
      `${LISTENER}:41002/tok/streets/{z}/{x}/{y}.pbf`,
    ],
  },
  aerial: {
    type: 'raster',
    tiles: [`${LISTENER}:41003/tok/aerial/{z}/{x}/{y}.jpg`],
  },
  heatmap: {
    type: 'raster',
    tiles: ['https://veloq.fit/veloq-tile/heatmap/{z}/{x}/{y}.png'],
  },
  upstream: {
    type: 'raster',
    tiles: ['https://tiles.example.org/{z}/{x}/{y}.png'],
  },
  track: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
};

function runSnippet(fetch: jest.Mock): FakeMap {
  const sandbox: Record<string, unknown> = { Date, Object, fetch };
  sandbox.window = sandbox;
  vm.runInNewContext(tileHostWarmScript(), sandbox);
  const map = fakeMapTileHostWarm(SOURCES);
  (sandbox._veloqTileWarm as { watch: (m: FakeMap) => void }).watch(map);
  return map;
}

/**
 * A camera over a flat ground in pixel units. The centre sits at the middle of the padded frame, and
 * a screen row away from it lands on the ground stretched by 1 / cos(pitch), as a tilted view does.
 */

describe('padded camera under tilt', () => {
  const bounds: [Pt, Pt] = [
    [400, 800],
    [600, 1000],
  ];
  const trackMiddle: Pt = [500, 900];
  const sheetCovers: Inset = { top: 0, right: 0, bottom: 900, left: 0 };

  it('fits a track so its middle is the camera centre at any pitch', () => {
    for (const pitch of [0, 45, 70]) {
      const { map } = makeMap({ center: [500, 900], pitch });
      const page = loadPage(map);
      page._veloqFitInset(bounds, sheetCovers, 0);
      expect(map.state.padding).toEqual(sheetCovers);
      expect(map.state.center[0]).toBeCloseTo(trackMiddle[0], 6);
      expect(map.state.center[1]).toBeCloseTo(trackMiddle[1], 6);
      expect(map.state.pitch).toBe(pitch);
    }
  });

  it('pads an opening fit so its middle is the camera centre at any pitch', () => {
    for (const pitch of [0, 45, 70]) {
      const { map } = makeMap({ center: [500, 900], pitch });
      const page = loadPage(map);
      map.state.center = map.cameraForBounds(bounds, { padding: sheetCovers }).center;
      page._veloqSetInset(sheetCovers, 0, sheetCovers);
      expect(map.state.center[0]).toBeCloseTo(trackMiddle[0], 6);
      expect(map.state.center[1]).toBeCloseTo(trackMiddle[1], 6);
    }
  });
});

describe('terrainReportScript', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('reports a DEM tile that fails after the map first goes idle', () => {
    const { posted, report } = loadReport();
    const map = fakeMap();
    report.watch(map);
    report.reportOnceSettled(map);

    map.emit('idle');
    jest.advanceTimersByTime(1000);
    expect(posted).toEqual([]);

    map.emit('error', { sourceId: 'terrain', tile: {} });
    jest.advanceTimersByTime(1000);
    expect(posted).toEqual([expect.objectContaining({ type: 'terrainUnavailable' })]);
  });

  it('reports once when failures precede the idle', () => {
    const { posted, report } = loadReport();
    const map = fakeMap();
    report.watch(map);
    report.reportOnceSettled(map);

    map.emit('error', { sourceId: 'terrain', tile: {} });
    map.emit('idle');
    jest.advanceTimersByTime(5000);
    expect(posted).toHaveLength(1);
  });

  it('stays silent when any tile was delivered', () => {
    const { posted, report } = loadReport();
    const map = fakeMap();
    report.watch(map);
    report.reportOnceSettled(map);

    map.emit('sourcedata', { sourceId: 'terrain', tile: {} });
    map.emit('error', { sourceId: 'terrain', tile: {} });
    map.emit('idle');
    jest.advanceTimersByTime(5000);
    expect(posted).toEqual([]);
  });

  it('asks the map to repaint when a DEM tile fails, so a late failure still reaches idle', () => {
    const { report } = loadReport();
    const map = fakeMap();
    report.watch(map);
    report.reportOnceSettled(map);

    map.emit('error', { sourceId: 'terrain', tile: {} });
    expect(map.repaints).toBe(1);

    map.emit('error', { sourceId: 'other', tile: {} });
    expect(map.repaints).toBe(1);
  });

  it('posts nothing when the terrain is removed before the report fires', () => {
    const { posted, report, veloq } = loadReport();
    const map = fakeMap();
    report.watch(map);
    report.reportOnceSettled(map);
    map.emit('error', { sourceId: 'terrain', tile: {} });
    map.emit('idle');

    veloq.terrain = null;
    jest.advanceTimersByTime(5000);
    expect(posted).toEqual([]);
  });

  it('cancels a scheduled report', () => {
    const { posted, report } = loadReport();
    const map = fakeMap();
    report.watch(map);
    report.reportOnceSettled(map);
    map.emit('error', { sourceId: 'terrain', tile: {} });
    map.emit('idle');

    report.cancel();
    jest.advanceTimersByTime(5000);
    expect(posted).toEqual([]);
  });
});

/**
 * Scenario: after a pause longer than the tile client keeps its connection,
 * the first pan's misses wait on a new handshake to the tile host. The page
 * knows a pan is coming a couple of hundred milliseconds before its first tile
 * ask, at `movestart`.
 *
 * Expected behaviour: `movestart` asks the loopback listener to warm each
 * source whose tiles it serves, once per source however many shards name it,
 * none for a source served from anywhere else, and not again for a source
 * warmed within the last few seconds.
 */

describe('tile host warm on movestart', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-03-01T10:00:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('asks the listener to warm each source it serves, once per source', () => {
    const fetch = jest.fn(() => Promise.resolve({ ok: true }));
    const map = runSnippet(fetch);

    map.fire('movestart');

    expect(fetch.mock.calls).toEqual([
      [`${LISTENER}:41001/tok/streets/warm`, { cache: 'no-store' }],
      [`${LISTENER}:41003/tok/aerial/warm`, { cache: 'no-store' }],
    ]);
  });

  it('sends nothing on a second movestart inside the interval, and warms again after it', () => {
    const fetch = jest.fn(() => Promise.resolve({ ok: true }));
    const map = runSnippet(fetch);

    map.fire('movestart');
    jest.advanceTimersByTime(TILE_HOST_WARM_INTERVAL_MS - 1);
    map.fire('movestart');
    expect(fetch).toHaveBeenCalledTimes(2);

    jest.advanceTimersByTime(1);
    map.fire('movestart');
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('ignores a warm the listener did not answer', async () => {
    const fetch = jest.fn(() => Promise.reject(new Error('connection refused')));
    const map = runSnippet(fetch);

    expect(() => map.fire('movestart')).not.toThrow();
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('sends nothing for a page whose tiles come from no listener', () => {
    const fetch = jest.fn(() => Promise.resolve({ ok: true }));
    const sandbox: Record<string, unknown> = { Date, Object, fetch };
    sandbox.window = sandbox;
    vm.runInNewContext(tileHostWarmScript(), sandbox);
    const map = fakeMapTileHostWarm({
      streets: { type: 'vector', tiles: ['veloq-tile://map/veloq-tile/streets/{z}/{x}/{y}.pbf'] },
    });
    (sandbox._veloqTileWarm as { watch: (m: FakeMap) => void }).watch(map);

    map.fire('movestart');

    expect(fetch).not.toHaveBeenCalled();
  });
});
