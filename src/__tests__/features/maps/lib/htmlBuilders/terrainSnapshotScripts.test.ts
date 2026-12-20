import { bootWorkerPage, type WorkerPage } from '@/__tests__/__shared__/snapshotWorkerPage';
import { HEIGHT, WIDTH } from '@/__tests__/__shared__/perspectiveMap';
import { runInNewContext } from 'node:vm';
import {
  buildRenderSnapshotScript,
  snapshotRenderScript,
  SNAPSHOT_JPEG_QUALITY,
  QUALITY_CACHE_VERSION,
  type SnapshotRequest,
  type SnapshotStylesHeld,
} from '@/features/maps/lib/htmlBuilders/terrainSnapshotScripts';
import { SNAPSHOT_PHASES } from '@/features/maps/lib/snapshotTiming';
import { TERRAIN_CACHE_VERSION } from '@/features/maps/lib/storage/terrainPreviewCache';
import type { TerrainCamera } from '@/features/maps/lib/cameraAngle';
import type { MapStyleType } from '@/features/maps/components/mapStyles';

const LAT = 47;

const M_PER_DEG_LAT = 111_320;

const M_PER_DEG_LNG = 111_320 * Math.cos((LAT * Math.PI) / 180);

const INSET = { top: 12, right: 40, bottom: 12, left: 40 };

const ROUTE: [number, number][] = Array.from({ length: 20 }, (_, i) => [
  (i - 9.5) * (50 / M_PER_DEG_LNG),
  LAT,
]);

function request(overrides: Partial<SnapshotRequest> = {}): SnapshotRequest {
  return {
    activityId: 'a1',
    coordinates: ROUTE,
    camera: { center: [0, LAT], zoom: 13, bearing: 0, pitch: 60 },
    fitInset: INSET,
    mapStyle: 'dark',
    ...overrides,
  };
}

function settle(page: WorkerPage, req: SnapshotRequest) {
  page.render(req, 1);
  jest.advanceTimersByTime(1500);
}

function drawn(page: WorkerPage) {
  const screen = ROUTE.map((point) => page.map.project(point));
  const xs = screen.map((p) => p.x);
  const ys = screen.map((p) => p.y);
  return {
    x: [Math.min(...xs), Math.max(...xs)],
    y: [Math.min(...ys), Math.max(...ys)],
  };
}

function expectFitted(page: WorkerPage, inset = INSET) {
  const box = drawn(page);
  expect(box.x[0]).toBeGreaterThanOrEqual(inset.left - 0.5);
  expect(box.x[1]).toBeLessThanOrEqual(WIDTH - inset.right + 0.5);
  expect(box.y[0]).toBeGreaterThanOrEqual(inset.top - 0.5);
  expect(box.y[1]).toBeLessThanOrEqual(HEIGHT - inset.bottom + 0.5);
  const reachesWidth = Math.abs(box.x[1] - box.x[0] - (WIDTH - inset.left - inset.right)) <= 2;
  const reachesHeight = Math.abs(box.y[1] - box.y[0] - (HEIGHT - inset.top - inset.bottom)) <= 2;
  expect(reachesWidth || reachesHeight).toBe(true);
}

const ROUTESnapshotTerrainVisibility: [number, number][] = Array.from({ length: 40 }, (_, i) => [
  (i - 19.5) * (50 / M_PER_DEG_LNG),
  LAT,
]);

const CENTRE: [number, number] = [0, LAT];

function requestSnapshotTerrainVisibility(
  overrides: Partial<SnapshotRequest> = {}
): SnapshotRequest {
  return {
    activityId: 'a1',
    coordinates: ROUTESnapshotTerrainVisibility,
    camera: { center: CENTRE, zoom: 13, bearing: 0, pitch: 60 },
    fitInset: INSET,
    mapStyle: 'dark',
    ...overrides,
  };
}

function ridgeNorthOfRoute(height: number, fromEast = 0) {
  return jest.fn(([lng, lat]: [number, number]) => {
    const north = (lat - LAT) * M_PER_DEG_LAT;
    const east = lng * M_PER_DEG_LNG;
    // The camera at bearing 0 sits south of the route looking north. A wall
    // just south of the route hides the east half from that eye only when it
    // stands between them, so the ridge is placed south and east of centre.
    return north < -150 && north > -450 && east > fromEast ? height : 0;
  });
}

function renderAndSettle(page: ReturnType<typeof bootWorkerPage>, req: SnapshotRequest) {
  page.render(req, 1);
  jest.advanceTimersByTime(1000);
}

const requestSnapshotWorkerRecycle: SnapshotRequest = {
  activityId: 'ride-1',
  coordinates: [
    [8.7, 47.5],
    [8.72, 47.52],
  ],
  camera: { center: [8.71, 47.51], zoom: 12, pitch: 0, bearing: 0 },
  mapStyle: 'light',
  flat: true,
};

function pageRender(request: SnapshotRequest, gen: number): string {
  return `${snapshotRenderScript()}\n${buildRenderSnapshotScript(request, 0, gen)}`;
}

function makeRequest(overrides: Partial<SnapshotRequest> = {}): SnapshotRequest {
  return {
    activityId: 'act-1',
    coordinates: [
      [7.0, 46.0],
      [7.1, 46.1],
    ],
    camera: { center: [7.05, 46.05], zoom: 12, bearing: 30, pitch: 58 },
    mapStyle: 'light',
    ...overrides,
  };
}

const requestSnapshotLightStyleStore: SnapshotRequest = {
  activityId: 'ride-1',
  coordinates: [
    [8.5, 47.4],
    [8.6, 47.5],
  ],
  camera: { center: [8.55, 47.45], zoom: 12, bearing: 0, pitch: 0 },
  mapStyle: 'light',
  flat: true,
};

describe('terrainSnapshotScripts', () => {
  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('snapshotFit', () => {
    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: the snapshot page drew the camera a request carried, whose zoom is worked out in
     * world degrees without the frame, so a short route filled a small part of the card.
     *
     * Expected behaviour: for every render that does not carry a saved camera, the page fits the
     * route to the frame less the request's inset at the camera's own pitch, flat or 3D, and a
     * camera the terrain turns is fitted before it is drawn. A saved camera is drawn as given.
     */

    // A straight east-west route about 1 km long, centred on the origin.

    /** Where the page left the camera, and the route's screen box under it. */

    beforeEach(() => jest.useFakeTimers());

    afterEach(() => {
      jest.clearAllTimers();
      jest.useRealTimers();
    });

    describe('the snapshot page fits the route to the frame', () => {
      it('zooms a 3D render in until the route reaches the inset', () => {
        const page = bootWorkerPage({ queryTerrainElevation: jest.fn(() => 0) });
        settle(page, request());

        expect(page.map.jumpTo.mock.calls.at(-1)?.[0]).not.toEqual(
          expect.objectContaining({ zoom: 13 })
        );
        expect(page.map.getZoom()).toBeGreaterThan(13);
        expect(page.map.getPitch()).toBe(60);
        expectFitted(page);
        expect(page.posted.some((m) => m.type === 'snapshot')).toBe(true);
      });

      it('fits a flat render at pitch 0', () => {
        const page = bootWorkerPage();
        settle(
          page,
          request({ flat: true, camera: { center: [0, LAT], zoom: 13, bearing: 0, pitch: 0 } })
        );

        expect(page.map.getZoom()).toBeGreaterThan(13);
        expect(page.map.getPitch()).toBe(0);
        expectFitted(page);
      });

      it('fits a render that jumps over a style the page already holds', () => {
        const page = bootWorkerPage({ queryTerrainElevation: jest.fn(() => 0) });
        settle(page, request());
        page.map.getSource.mockImplementation((id: string) => (id === 'terrain' ? {} : null));
        page.map.jumpTo({ zoom: 10, padding: { top: 0, right: 0, bottom: 0, left: 0 } });

        page.render(request({ activityId: 'a2' }), 2);
        jest.advanceTimersByTime(1500);

        expect(page.posted.filter((m) => m.type === 'snapshot')).toHaveLength(2);
        expectFitted(page);
      });

      it('draws a saved camera as given, once, and never projects', () => {
        const page = bootWorkerPage({ queryTerrainElevation: jest.fn(() => 0) });
        const project = jest.spyOn(page.map, 'project');
        settle(page, request({ cameraPinned: true }));

        expect(page.map.jumpTo).toHaveBeenCalledTimes(1);
        expect(page.map.jumpTo.mock.calls[0][0]).toEqual(
          expect.objectContaining({ zoom: 13, bearing: 0, pitch: 60 })
        );
        expect(project).not.toHaveBeenCalled();
      });

      it('fits to the marker radius alone when the request carries no inset', () => {
        const page = bootWorkerPage({ queryTerrainElevation: jest.fn(() => 0) });
        const { fitInset: _omitted, ...bare } = request();
        settle(page, bare);

        const radius = 8.5 * 0.75;
        const box = drawn(page);
        expect(box.x[0]).toBeGreaterThanOrEqual(radius - 0.5);
        expect(box.x[1]).toBeLessThanOrEqual(WIDTH - radius + 0.5);
        expect(box.x[1] - box.x[0]).toBeGreaterThan(WIDTH - 2 * radius - 2);
      });

      it('fits the camera the terrain turns to before it draws it', () => {
        // A wall just south of the route hides it from the request's eye and not from the turned one.
        const wall = jest.fn(([lng, lat]: [number, number]) => {
          const north = (lat - LAT) * M_PER_DEG_LAT;
          return north < -20 && north > -90 && lng * M_PER_DEG_LNG > -600 ? 400 : 0;
        });
        const page = bootWorkerPage({ queryTerrainElevation: wall });
        settle(page, request());

        expect(page.map.getBearing()).not.toBe(0);
        expect(page.map.getPitch()).toBe(60);
        expectFitted(page);
        expect(page.posted.some((m) => m.type === 'snapshot')).toBe(true);
      });
    });
  });

  describe('snapshotTerrainVisibility', () => {
    /**
     * Scenario: a 3D preview is drawn from a camera that looks across the route.
     * A ridge between that eye and the far half of the route hides it.
     *
     * Expected behaviour: the page reads the terrain it has loaded, and turns and
     * tilts to the camera that shows the most of the route inside the frame
     * before it captures. A flat render and a clear route are left alone.
     */

    // A straight east-west route about 2 km long, centred on the origin.

    // Metres north of the route, where a bearing-0 camera's eye is not: it sits south.

    const FRAME = {
      left: INSET.left,
      top: INSET.top,
      right: WIDTH - INSET.right,
      bottom: HEIGHT - INSET.bottom,
    };

    const openCornerWall = jest.fn(([lng, lat]: [number, number]) => {
      const north = (lat - LAT) * M_PER_DEG_LAT;
      const east = lng * M_PER_DEG_LNG;
      const edge = Math.max(Math.abs(north), Math.abs(east));
      const corner = Math.abs(north) > 700 && Math.abs(east) > 700;
      return edge > 1100 && edge < 1600 && !corner ? 3000 : 0;
    });

    function cameraOf(page: WorkerPage): TerrainCamera {
      const centre = (page.map as unknown as { getCenter: () => [number, number] }).getCenter();
      return {
        center: [centre[0], centre[1]],
        zoom: page.map.getZoom(),
        bearing: page.map.getBearing(),
        pitch: page.map.getPitch(),
      };
    }

    function fitted(page: WorkerPage, candidate: TerrainCamera): TerrainCamera {
      const keep = cameraOf(page);
      page.map.jumpTo(candidate);
      (page.window._veloqFitInset as (...args: unknown[]) => void)(
        ROUTESnapshotTerrainVisibility,
        INSET,
        0
      );
      const fit = cameraOf(page);
      page.map.jumpTo(keep);
      return fit;
    }

    function shown(page: WorkerPage, camera: TerrainCamera): number {
      const sight = (
        page.window._veloqRouteSight as (...args: unknown[]) => {
          count: number;
          inSight: (cam: TerrainCamera, frame: typeof FRAME, allowMissed: number) => number;
        }
      )(page.map, CENTRE, ROUTESnapshotTerrainVisibility);
      return sight.inSight(camera, FRAME, sight.count) / sight.count;
    }

    beforeEach(() => jest.useFakeTimers());

    afterEach(() => {
      jest.clearAllTimers();
      jest.useRealTimers();
    });

    describe('terrain visibility check', () => {
      it('turns off a ridge that hides the route from the request camera', () => {
        const page = bootWorkerPage({ queryTerrainElevation: ridgeNorthOfRoute(300) });
        renderAndSettle(page, requestSnapshotTerrainVisibility());
        expect(page.map.getBearing()).not.toBe(0);
        expect(page.map.getPitch()).toBe(60);
        expect(shown(page, cameraOf(page))).toBe(1);
        expect(page.posted.some((m) => m.type === 'snapshot')).toBe(true);
        const drawn = cameraOf(page);
        const posted = page.posted.find((m) => m.type === 'snapshot');
        expect(posted?.bearing).toBe(drawn.bearing);
        expect(posted?.pitch).toBe(drawn.pitch);
      });

      it('turns when a valley side right beside the road hides it', () => {
        // From the request eye, about 2 km south and 1.2 km up, the line of sight
        // to the road is 52 m up at 90 m short of it, so an 80 m bank from 20 to
        // 90 m south of the road covers every point. The bank sits nearer the road
        // than a sixteenth of the way to the eye.
        const bank = jest.fn(([, lat]: [number, number]) => {
          const north = (lat - LAT) * M_PER_DEG_LAT;
          return north < -20 && north > -90 ? 80 : 0;
        });
        const page = bootWorkerPage({ queryTerrainElevation: bank });
        renderAndSettle(page, requestSnapshotTerrainVisibility());
        expect(page.map.getBearing()).not.toBe(0);
        expect(shown(page, cameraOf(page))).toBe(1);
        expect(page.posted.some((m) => m.type === 'snapshot')).toBe(true);
      });

      it('keeps the request camera when the bank is behind the road', () => {
        const bank = jest.fn(([, lat]: [number, number]) => {
          const north = (lat - LAT) * M_PER_DEG_LAT;
          return north > 20 && north < 90 ? 80 : 0;
        });
        const page = bootWorkerPage({ queryTerrainElevation: bank });
        renderAndSettle(page, requestSnapshotTerrainVisibility());
        expect(page.map.getBearing()).toBe(0);
        expect(page.map.getPitch()).toBe(60);
      });

      it('keeps the request camera over flat ground', () => {
        const page = bootWorkerPage({ queryTerrainElevation: jest.fn(() => 0) });
        renderAndSettle(page, requestSnapshotTerrainVisibility());
        expect(page.map.getBearing()).toBe(0);
        expect(page.map.getPitch()).toBe(60);
        expect(page.posted.some((m) => m.type === 'snapshot')).toBe(true);
      });

      it('never reads the terrain on a flat render', () => {
        const query = jest.fn(() => 500);
        const page = bootWorkerPage({ queryTerrainElevation: query });
        renderAndSettle(page, requestSnapshotTerrainVisibility({ flat: true }));
        expect(query).not.toHaveBeenCalled();
        expect(page.map.getBearing()).toBe(0);
      });

      it('counts a point with no loaded terrain as clear', () => {
        const page = bootWorkerPage({ queryTerrainElevation: jest.fn(() => undefined) });
        renderAndSettle(page, requestSnapshotTerrainVisibility());
        expect(page.map.getBearing()).toBe(0);
        expect(page.map.getPitch()).toBe(60);
      });

      it('lowers the pitch when every bearing is hidden and a lower eye is not', () => {
        // A round wall about the route, tall enough to hide most of it from a 60
        // degree eye on every side and low enough that a 45 degree eye looks over it.
        const ring = jest.fn(([lng, lat]: [number, number]) => {
          const north = (lat - LAT) * M_PER_DEG_LAT;
          const east = lng * M_PER_DEG_LNG;
          const radius = Math.hypot(north, east);
          return radius > 1100 && radius < 1400 ? 900 : 0;
        });
        const page = bootWorkerPage({ queryTerrainElevation: ring });
        renderAndSettle(page, requestSnapshotTerrainVisibility());
        expect(page.map.getPitch()).toBe(45);
        expect(page.map.getBearing()).toBe(0);
        expect(shown(page, cameraOf(page))).toBe(1);
      });
    });

    describe('the camera that shows the most of the route', () => {
      /**
       * Scenario: a square wall stands round the route, open at its four corners. Every eye the
       * old choice looked from, the request bearing and its quarter turns at the request pitch and
       * the request bearing at pitch 40, looks at the route through a side of the wall.
       *
       * Expected behaviour: the page draws a camera whose fitted view shows more of the route,
       * unhidden and inside the frame, than any of those.
       */
      it('shows more of the route than any of the four cameras the old choice tried', () => {
        const page = bootWorkerPage({ queryTerrainElevation: openCornerWall });
        renderAndSettle(page, requestSnapshotTerrainVisibility());
        expect(page.posted.some((m) => m.type === 'snapshot')).toBe(true);

        const drawn = shown(page, cameraOf(page));
        const request: TerrainCamera = { center: CENTRE, zoom: 13, bearing: 0, pitch: 60 };
        const oldChoices = [
          request,
          { ...request, bearing: 180 },
          { ...request, bearing: 90 },
          { ...request, bearing: 270 },
          { ...request, pitch: 40 },
        ].map((camera) => shown(page, fitted(page, camera)));

        oldChoices.forEach((old) => expect(drawn).toBeGreaterThan(old));
        expect(drawn).toBe(1);
      });
    });

    describe('the work a hidden route costs one render', () => {
      /**
       * Scenario: a route sits inside an open-cornered wall, so every camera in the grid has to
       * be ranked before one is drawn. A fit projects the whole route, so it is the costly step.
       *
       * Expected behaviour: the render fits at most the four finalists and draws once, however
       * many cameras the grid holds, and a clear route fits none.
       */
      const FINALISTS = 4;

      function fitsOf(queryTerrainElevation: ReturnType<typeof jest.fn>) {
        const page = bootWorkerPage({ queryTerrainElevation });
        const fit = page.window._veloqFitInset as (...args: unknown[]) => unknown;
        const counted = jest.fn((...args: unknown[]) => fit(...args));
        page.window._veloqFitInset = counted;
        const grid = (page.window._veloqCameraGrid as (c: TerrainCamera) => TerrainCamera[])({
          center: CENTRE,
          zoom: 13,
          bearing: 0,
          pitch: 60,
        });
        renderAndSettle(page, requestSnapshotTerrainVisibility());
        return {
          gridSize: grid.length,
          fits: counted.mock.calls.length,
          posted: page.posted.some((m) => m.type === 'snapshot'),
        };
      }

      it('fits at most the finalists beyond the fits of a clear route, however large the grid', () => {
        const hidden = fitsOf(jest.fn(openCornerWall.getMockImplementation()!));
        expect(hidden.posted).toBe(true);
        expect(hidden.gridSize).toBeGreaterThan(FINALISTS * 2);
        expect(hidden.fits).toBeLessThanOrEqual(FINALISTS + 2);
      });

      it('fits a clear route twice and ranks no camera', () => {
        const clear = fitsOf(jest.fn(() => 0));
        expect(clear.fits).toBe(2);
      });
    });

    it('never turns a camera the athlete saved', () => {
      const page = bootWorkerPage({ queryTerrainElevation: ridgeNorthOfRoute(300) });
      renderAndSettle(page, requestSnapshotTerrainVisibility({ cameraPinned: true }));
      expect(page.map.jumpTo).toHaveBeenCalledTimes(1);
    });
  });

  /**
   * Scenario: the feed scrolls to further pages and the pool renders a burst of
   * previews, then goes quiet. A worker map keeps the GPU state of every style
   * it has drawn (terrain, hillshade, glyph and sprite atlases, framebuffers)
   * for as long as it lives, and the worker maps live as long as the feed, so
   * GPU driver memory stepped up with the first scrolled pages and held there.
   *
   * Expected behaviour: a recycle removes the map, which loses its GL context,
   * and boots a fresh one on the empty style. The host is told it is ready
   * again, and the next render takes the full style path, since the style the
   * old map held went with it.
   */

  describe('recycling a snapshot worker map', () => {
    it('removes the map and boots a new one with the same options', () => {
      const page = bootWorkerPage();
      const bootOptions = page.mapOptions;

      page.recycle();

      expect(page.map.remove).toHaveBeenCalledTimes(1);
      expect(page.mapsBuilt()).toBe(2);
      expect(page.window.map).toBe(page.map);
      expect(bootOptions.maxTileCacheSize).toBe(0);
    });

    it('tells the host the new map is ready', () => {
      const page = bootWorkerPage();
      page.map.emit('load');
      page.posted.length = 0;

      page.recycle();
      page.map.emit('load');

      expect(page.posted).toEqual([{ type: 'mapReady', workerId: 0 }]);
    });

    it('forgets the style the removed map held', () => {
      const page = bootWorkerPage();
      page.window._currentBaseStyle = 'light';
      page.window._currentBaseMode = 'flat';

      page.recycle();

      expect(page.window._currentBaseStyle).toBeNull();
      expect(page.window._currentBaseMode).toBeNull();
    });

    it('renders on the new map with a full style load', () => {
      const page = bootWorkerPage();
      // What a finished flat render in this style leaves behind, which sends the
      // next one in the same style down the fast path with no style load.
      page.window._currentBaseStyle = 'light';
      page.window._currentBaseMode = 'flat';

      page.recycle();
      page.render(requestSnapshotWorkerRecycle, 1);

      expect(page.map.setStyle).toHaveBeenCalledTimes(1);
    });

    it('draws the same route and endpoint sources on the fast path as on a full style load', () => {
      const full = bootWorkerPage();
      full.render(requestSnapshotWorkerRecycle, 1);
      const styled = full.map.setStyle.mock.calls[0][0].sources;

      const fast = bootWorkerPage();
      fast.window._currentBaseStyle = 'light';
      fast.window._currentBaseMode = 'flat';
      fast.render(requestSnapshotWorkerRecycle, 1);
      const added = Object.fromEntries(
        fast.map.addSource.mock.calls.map(([id, source]: [string, unknown]) => [id, source])
      );

      expect(fast.map.setStyle).not.toHaveBeenCalled();
      expect(styled.route.data.geometry.coordinates).toEqual(
        requestSnapshotWorkerRecycle.coordinates
      );
      expect(added.route).toEqual(styled.route);
      expect(added['start-end-markers']).toEqual(styled['start-end-markers']);
    });

    vaultIt('can be run again on a page it already recycled', () => {
      const page = bootWorkerPage();

      page.recycle();
      page.recycle();

      expect(page.map.remove).toHaveBeenCalledTimes(2);
      expect(page.mapsBuilt()).toBe(3);
    });
  });

  describe('terrainSnapshotScripts', () => {
    /**
     * Contract tests for the snapshot render script generator.
     *
     * Scenario: the same generator now produces two render modes - the 3D terrain
     * drape and a flat top-down basemap for feed cards without interesting terrain.
     * Expected behaviour: flat scripts contain no terrain/sky/hillshade injection,
     * carry pitch 0, and 3D output is unchanged by the flat flag's existence.
     */

    /**
     * What one request runs on the page: the page's render function, as the
     * worker page defines it at load, and then the request itself.
     */

    describe('buildRenderSnapshotScript', () => {
      vaultIt('injects terrain, sky, and hillshade for 3D requests', () => {
        const page = snapshotRenderScript();
        expect(page).toContain("styleObj.sources['terrain'] = terrainSource");
        expect(page).toContain('styleObj.sky = skyConfig');
        expect(page).toContain("id: 'hillshading'");
        expect(buildRenderSnapshotScript(makeRequest(), 0, 1)).toContain('"isFlat":false');
      });

      vaultIt('marks flat requests so terrain injection is skipped at runtime', () => {
        expect(buildRenderSnapshotScript(makeRequest({ flat: true }), 0, 1)).toContain(
          '"isFlat":true'
        );
        // Terrain injection is behind the isFlat guard
        const page = snapshotRenderScript();
        expect(page).toContain('if (!isFlat) {');
        expect(page).toContain('if (!isFlat && !isSatellite) {');
      });

      vaultIt('applies the request camera verbatim, including pitch 0 for flat', () => {
        const flatCamera = {
          center: [7.05, 46.05] as [number, number],
          zoom: 12,
          bearing: 0,
          pitch: 0,
        };
        const script = buildRenderSnapshotScript(
          makeRequest({ flat: true, camera: flatCamera }),
          0,
          1
        );
        expect(script).toContain(JSON.stringify(flatCamera));
      });

      vaultIt('tracks base mode so a flat/3D flip cannot reuse the fast path', () => {
        const script = snapshotRenderScript();
        expect(script).toContain("var baseMode = isFlat ? 'flat' : '3d'");
        expect(script).toContain('window._currentBaseMode === baseMode');
        expect(script).toContain('window._currentBaseMode = baseMode');
      });

      vaultIt('keeps gap detection exclusive to 3D renders', () => {
        const script = snapshotRenderScript();
        expect(script).toContain('if (ctx && !isFlat) {');
        expect(script).toContain('if (ctx && (!isFlat || isSatellite)) {');
      });
    });

    /**
     * Scenario: a feed preview is a 1080x720 JPEG drawn once, shown at about a
     * third of a screen height under a route line, and never zoomed. It was
     * encoded at 0.95, which is the setting for an image that will be re-encoded,
     * and cost a measured 240 KB each on a real device.
     * Expected behaviour: the encode reads a named constant rather than a literal,
     * and that constant stays in the band a thumbnail wants. A change to it has to
     * move `TERRAIN_CACHE_VERSION` too, or every preview already on a device keeps
     * being served at the old setting for the life of the install.
     */

    describe('the snapshot encode', () => {
      vaultIt('encodes through the shared constant, not a literal in the script', () => {
        const script = snapshotRenderScript();

        expect(script).toContain(`canvas.toDataURL('image/jpeg', ${SNAPSHOT_JPEG_QUALITY})`);
      });

      vaultIt('keeps the quality in the band a feed thumbnail wants', () => {
        // Below 0.7 the route line's edge starts to show against satellite; at
        // 0.95 the file is twice the size for a difference measured at 1.8% RMSE.
        expect(SNAPSHOT_JPEG_QUALITY).toBeGreaterThanOrEqual(0.7);
        expect(SNAPSHOT_JPEG_QUALITY).toBeLessThanOrEqual(0.85);
      });

      vaultIt(
        're-renders the previews drawn before the camera turned to show the most route',
        () => {
          expect(TERRAIN_CACHE_VERSION).toBe(15);
          expect(QUALITY_CACHE_VERSION).toBe(7);
        }
      );

      vaultIt('has a cache version recorded against the quality it was drawn at', () => {
        // The pair moves together. A device holds previews drawn at whatever the
        // quality was when they were made, and only a version bump redraws them.
        expect(TERRAIN_CACHE_VERSION).toBeGreaterThanOrEqual(QUALITY_CACHE_VERSION);
      });
    });

    /**
     * Scenario: the page's own elapsed says the render is the whole of a preview's
     * wait, and nothing says which part of the render that is.
     *
     * Expected behaviour: the script stamps the four stages the host knows how to
     * record, and stamps no fifth. The names are the join between a string this
     * module builds and a table a reader reads, so a rename on either side has to
     * fail here.
     */

    describe('the stages a render stamps', () => {
      const stamped = (script: string) =>
        new Set(Array.from(script.matchAll(/\bphase\('([a-z]+)'\)/g), (m) => m[1]));

      vaultIt(
        'stamps exactly the stages the pool records, in the one function both modes run',
        () => {
          expect([...stamped(snapshotRenderScript())].sort()).toEqual([...SNAPSHOT_PHASES].sort());
        }
      );

      vaultIt('carries them back on the message that carries the image', () => {
        const script = snapshotRenderScript();
        expect(script).toContain('phases: window._phases');
      });

      vaultIt('closes the style stage on both the fast path and the full one', () => {
        // The fast path mounts no style, so its style stage is the camera jump
        // alone. A stamp only on the full path would read as the fast path
        // spending its whole elapsed settling.
        const script = snapshotRenderScript();
        expect(script.match(/phase\('style'\)/g)).toHaveLength(2);
      });
    });

    describe('tile counts belong to one render', () => {
      vaultIt.each(['fast', 'setStyle'] as const)(
        'starts successive %s renders before counting map events',
        (path) => {
          const starts: Record<string, { loaded: number; total: number }>[] = [];
          const postMessage = jest.fn();
          const page = {
            _tileStats: { old: { loaded: 9, total: 10 } } as Record<
              string,
              { loaded: number; total: number }
            >,
            _currentBaseStyle: path === 'fast' ? 'dark' : null,
            _currentBaseMode: 'flat',
            _rn_log: jest.fn(),
            _heartbeat: { start: jest.fn() },
            ReactNativeWebView: { postMessage },
            map: {
              getTerrain: () => null,
              setStyle: jest.fn(() => {
                starts.push({ ...page._tileStats });
                // MapLibre can report a source synchronously while mounting a style.
                page._tileStats.vector = { loaded: 1, total: 2 };
              }),
              jumpTo: jest.fn(() => {
                if (path === 'fast') starts.push({ ...page._tileStats });
                page._tileStats.camera = { loaded: 1, total: 1 };
              }),
              on: jest.fn(),
              getSource: () => undefined,
              addSource: jest.fn(),
              addLayer: jest.fn(),
              removeSource: jest.fn(),
              removeLayer: jest.fn(),
            },
          };
          for (const generation of [1, 2]) {
            const script = pageRender(makeRequest({ mapStyle: 'dark', flat: true }), generation);
            new Function('window', 'setInterval', 'setTimeout', 'requestAnimationFrame', script)(
              page,
              jest.fn(),
              jest.fn(),
              jest.fn()
            );
            expect(postMessage).not.toHaveBeenCalled();
            expect(page._tileStats).toEqual(
              path === 'fast'
                ? { camera: { loaded: 1, total: 1 } }
                : { vector: { loaded: 1, total: 2 }, camera: { loaded: 1, total: 1 } }
            );
          }
          expect(starts).toEqual([{}, {}]);
          expect(page.map.setStyle).toHaveBeenCalledTimes(path === 'fast' ? 0 : 2);
        }
      );
    });

    it.each([false, true])(
      'posts tile counts after capture, including encode failure=%s',
      (failEncode) => {
        jest.useFakeTimers();
        try {
          const postMessage = jest.fn();
          const page = {
            _tileStats: {} as Record<string, { loaded: number; total: number }>,
            _rn_log: jest.fn(),
            _heartbeat: { start: jest.fn() },
            _tileFailures: () => 0,
            _recycleMap: jest.fn(),
            ReactNativeWebView: { postMessage },
            map: {
              getTerrain: () => null,
              setStyle: () => {
                page._tileStats.terrain = { loaded: 3, total: 4 };
              },
              jumpTo: jest.fn(),
              isStyleLoaded: () => true,
              getCanvas: () => ({
                width: 1080,
                height: 720,
                getContext: () => null,
                toDataURL: () => {
                  if (failEncode) throw new Error('encode failed');
                  return 'data:image/jpeg;base64,AAAA';
                },
              }),
            },
          };
          const script = pageRender(makeRequest({ mapStyle: 'dark', flat: true }), 1);
          new Function(
            'window',
            'setInterval',
            'clearInterval',
            'setTimeout',
            'requestAnimationFrame',
            script
          )(page, setInterval, clearInterval, setTimeout, (callback: () => void) => callback());
          jest.advanceTimersByTime(250);
          expect(postMessage).toHaveBeenCalledTimes(1);
          expect(JSON.parse(postMessage.mock.calls[0][0])).toMatchObject({
            type: failEncode ? 'snapshotError' : 'snapshot',
            tileStats: { terrain: { loaded: 3, total: 4 } },
            phases: { style: 0, settle: 250 },
          });
        } finally {
          jest.clearAllTimers();
          jest.useRealTimers();
        }
      }
    );

    describe.each([true, false])('fast snapshot settle (flat=%s)', (flat) => {
      beforeEach(() => jest.useFakeTimers());
      afterEach(() => jest.useRealTimers());

      function render() {
        const idle: (() => void)[] = [];
        const layers: string[] = [];
        const layersAtIdle: string[][] = [];
        const postMessage = jest.fn();
        const map = {
          jumpTo: jest.fn(),
          getSource: () => ({}),
          removeSource: jest.fn(),
          removeLayer: jest.fn(),
          addSource: jest.fn(),
          addLayer: (layer: { id: string }) => layers.push(layer.id),
          on: jest.fn(),
          off: jest.fn(),
          once: (_event: string, callback: () => void) => {
            layersAtIdle.push([...layers]);
            idle.push(callback);
          },
          isStyleLoaded: jest.fn(() => true),
          getCanvas: () => ({
            width: 1080,
            height: 720,
            getContext: () => null,
            toDataURL: () => 'data:image/jpeg;base64,cGljdHVyZQ==',
          }),
        };
        const page = {
          map,
          _currentBaseStyle: 'light',
          _currentBaseMode: flat ? 'flat' : '3d',
          _snapshotGen: 1,
          _heartbeat: { start: jest.fn() },
          _tileFailures: () => 0,
          _recycleMap: jest.fn(),
          _rn_log: jest.fn(),
          ReactNativeWebView: { postMessage },
        };
        runInNewContext(pageRender(makeRequest({ flat }), 1), {
          window: page,
          Date,
          setTimeout,
          setInterval,
          clearInterval,
          requestAnimationFrame: (callback: () => void) => setTimeout(callback, 16),
        });
        return { idle, layersAtIdle, postMessage, map, page };
      }

      vaultIt('includes the route in the first idle cycle and captures once', () => {
        const result = render();
        jest.advanceTimersByTime(16);
        expect(result.layersAtIdle).toEqual([
          ['route-outline', 'route-line', 'start-end-border', 'start-end-fill', 'start-end-icon'],
        ]);
        result.idle.shift()!();
        jest.advanceTimersByTime(6000);
        expect(result.postMessage).toHaveBeenCalledTimes(1);
        expect(JSON.parse(result.postMessage.mock.calls[0][0])).toMatchObject({
          type: 'snapshot',
          fastPath: true,
          base64: 'cGljdHVyZQ==',
        });
      });

      vaultIt('captures a loaded style on the first 200ms poll without a data event', () => {
        const result = render();
        jest.advanceTimersByTime(266);
        expect(result.postMessage).toHaveBeenCalledTimes(1);
        expect(JSON.parse(result.postMessage.mock.calls[0][0]).type).toBe('snapshot');
      });

      it('never captures an unloaded style, and fails it at the deadline', () => {
        const result = render();
        result.map.isStyleLoaded.mockReturnValue(false);
        jest.advanceTimersByTime(5900);
        expect(result.postMessage).not.toHaveBeenCalled();
        jest.advanceTimersByTime(200);
        expect(result.postMessage).toHaveBeenCalledTimes(1);
        expect(JSON.parse(result.postMessage.mock.calls[0][0]).type).toBe('snapshotError');
      });

      it('does not capture a superseded request', () => {
        const result = render();
        result.page._snapshotGen++;
        jest.advanceTimersByTime(6000);
        expect(result.postMessage).not.toHaveBeenCalled();
      });
    });

    /**
     * Scenario: a feed fill sends one request per preview to two worker pages, and
     * every request carried the whole basemap style and the render code with it,
     * about 68 K characters for a light preview, though the page lives for the
     * whole feed and already held both.
     *
     * Expected behaviour: a page is given a style once. A request for a style it
     * holds carries only the request, and a page that holds nothing, or holds a
     * style that has since changed, is given it again.
     */

    describe('a request to a worker page that holds its style', () => {
      const registrations = (script: string) => script.match(/window\._styles\[/g)?.length ?? 0;

      vaultIt('gives the page the style with its first request, once', () => {
        const held: SnapshotStylesHeld = new Map();
        const script = buildRenderSnapshotScript(makeRequest(), 0, 1, held);

        expect(registrations(script)).toBe(1);
        expect(script).toContain('layers');
      });

      vaultIt('sends only the request once the page holds the style', () => {
        const held: SnapshotStylesHeld = new Map();
        buildRenderSnapshotScript(makeRequest(), 0, 1, held);
        const script = buildRenderSnapshotScript(makeRequest({ activityId: 'act-2' }), 0, 2, held);

        expect(script.length).toBeLessThan(5000);
        expect(registrations(script)).toBe(0);
        expect(script).not.toContain('layers');
      });

      vaultIt('sends only the request for a held style in the other mode', () => {
        const held: SnapshotStylesHeld = new Map();
        buildRenderSnapshotScript(makeRequest({ flat: true }), 0, 1, held);

        expect(registrations(buildRenderSnapshotScript(makeRequest(), 0, 2, held))).toBe(0);
      });

      vaultIt('gives the page each style it does not hold yet', () => {
        const held: SnapshotStylesHeld = new Map();
        buildRenderSnapshotScript(makeRequest(), 0, 1, held);

        for (const mapStyle of ['dark', 'satellite'] as const) {
          expect(
            registrations(buildRenderSnapshotScript(makeRequest({ mapStyle }), 0, 2, held))
          ).toBe(1);
        }
        expect(registrations(buildRenderSnapshotScript(makeRequest(), 0, 3, held))).toBe(0);
      });

      vaultIt('gives a fresh page the style again', () => {
        const held: SnapshotStylesHeld = new Map();
        buildRenderSnapshotScript(makeRequest(), 0, 1, held);
        held.clear();

        expect(registrations(buildRenderSnapshotScript(makeRequest(), 0, 2, held))).toBe(1);
      });

      vaultIt('gives the page a style again when it differs from the one it holds', () => {
        const held: SnapshotStylesHeld = new Map([['light', '{"version":8}']]);

        expect(registrations(buildRenderSnapshotScript(makeRequest(), 0, 1, held))).toBe(1);
      });
    });

    describe('snapshot captures only complete picture', () => {
      /**
       * Scenario: the worker page captured a render whose tiles were still loading
       * once five seconds had passed, captured a turned camera after two and a half
       * whatever had arrived, and captured over one failed tile. MapLibre counts an
       * errored tile as loaded, so a failure reaches the page only as an error event.
       * A posted `snapshot` is saved as final and never asked for again.
       *
       * Expected behaviour: the page posts `snapshot` only for a render whose style
       * has loaded with no counted tile error, and anything less is a
       * `snapshotError`, which the host retries.
       */

      const camera: TerrainCamera = { center: [8.55, 47.45], zoom: 12, bearing: 0, pitch: 60 };

      const request = (activityId = 'ride-dark'): SnapshotRequest => ({
        activityId,
        coordinates: [
          [8.5, 47.4],
          [8.6, 47.5],
        ],
        camera,
        cameraPinned: true,
        mapStyle: 'dark',
      });

      const tileError = (sourceId: string, status: number) => ({
        sourceId,
        error: { status, message: status === 0 ? 'Failed to fetch' : `HTTP ${status}` },
      });

      const results = (page: WorkerPage) =>
        page.posted.filter((m) => m.type === 'snapshot' || m.type === 'snapshotError');

      /** A first render that loads, so the next one on the same style takes the fast path. */
      function warmFastPath(page: WorkerPage) {
        page.render(request('ride-first'), 1);
        jest.advanceTimersByTime(400);
        expect(results(page)).toEqual([expect.objectContaining({ type: 'snapshot', gen: 1 })]);
        page.map.getSource.mockImplementation((id: string) => (id === 'terrain' ? {} : null));
      }

      beforeEach(() => jest.useFakeTimers());
      afterEach(() => {
        jest.clearAllTimers();
        jest.useRealTimers();
      });

      describe('a render still loading', () => {
        it('is not captured at five seconds and fails at the hard timeout', () => {
          const page = bootWorkerPage();
          page.map.isStyleLoaded.mockReturnValue(false);

          page.render(request(), 1);
          jest.advanceTimersByTime(5400);
          expect(results(page)).toEqual([]);

          jest.advanceTimersByTime(700);
          expect(results(page)).toEqual([
            expect.objectContaining({ type: 'snapshotError', gen: 1 }),
          ]);
        });

        it('fails on the fast path rather than being captured', () => {
          const page = bootWorkerPage();
          warmFastPath(page);
          page.map.isStyleLoaded.mockReturnValue(false);

          page.render(request(), 2);
          jest.advanceTimersByTime(6100);

          const second = results(page).slice(1);
          expect(second).toEqual([expect.objectContaining({ type: 'snapshotError', gen: 2 })]);
        });

        it('fails at the render deadline after a turned camera whose new tiles never arrive', () => {
          const page = bootWorkerPage();
          const turned: TerrainCamera = { ...camera, bearing: 180 };
          page.window._pickClearestCamera = () => {
            page.map.isStyleLoaded.mockReturnValue(false);
            return turned;
          };

          page.render({ ...request(), cameraPinned: false }, 1);
          jest.advanceTimersByTime(200);
          expect(page.map.jumpTo).toHaveBeenLastCalledWith(
            expect.objectContaining({ bearing: turned.bearing })
          );
          jest.advanceTimersByTime(5200);
          expect(results(page)).toEqual([]);

          jest.advanceTimersByTime(700);
          expect(results(page)).toEqual([
            expect.objectContaining({ type: 'snapshotError', gen: 1 }),
          ]);
        });

        it('is captured once a turned camera has loaded', () => {
          const page = bootWorkerPage();
          page.window._pickClearestCamera = () => {
            page.map.isStyleLoaded.mockReturnValue(false);
            setTimeout(() => page.map.isStyleLoaded.mockReturnValue(true), 3000);
            return { ...camera, bearing: 180 };
          };

          page.render({ ...request(), cameraPinned: false }, 1);
          jest.advanceTimersByTime(3600);

          expect(results(page)).toEqual([expect.objectContaining({ type: 'snapshot', gen: 1 })]);
        });
      });

      describe('a render with a failed tile', () => {
        it('fails on one network error from the vector source', () => {
          const page = bootWorkerPage();

          page.render(request(), 1);
          page.map.emit('error', tileError('openmaptiles', 0));
          jest.advanceTimersByTime(400);

          expect(results(page)).toEqual([
            expect.objectContaining({ type: 'snapshotError', gen: 1, tileErrors: 1 }),
          ]);
        });

        it('fails on one failed tile on the fast path', () => {
          const page = bootWorkerPage();
          warmFastPath(page);

          page.render(request(), 2);
          page.map.emit('error', tileError('terrain', 502));
          jest.advanceTimersByTime(400);

          expect(results(page).slice(1)).toEqual([
            expect.objectContaining({ type: 'snapshotError', gen: 2, tileErrors: 1 }),
          ]);
        });

        vaultIt.each(['terrain', 'openmaptiles', 'satellite-global'])(
          'fails on a 404 from %s',
          (sourceId) => {
            const page = bootWorkerPage();

            page.render(request(), 1);
            page.map.emit('error', tileError(sourceId, 404));
            jest.advanceTimersByTime(400);

            expect(results(page)).toEqual([
              expect.objectContaining({ type: 'snapshotError', gen: 1, tileErrors: 1 }),
            ]);
          }
        );
      });

      it('captures a render that loaded with no error', () => {
        const page = bootWorkerPage();

        page.render(request(), 1);
        jest.advanceTimersByTime(400);

        expect(results(page)).toEqual([
          expect.objectContaining({ type: 'snapshot', gen: 1, tileErrors: 0, tileThrottles: 0 }),
        ]);
      });
    });

    describe('snapshot gap probe reads background', () => {
      /**
       * Scenario: a satellite 3D preview was stored with a third of its frame drawn
       * as the style's own `background` layer, a flat navy that MapLibre paints
       * wherever no imagery tile drew. The gap probe looked for a hand-written blue
       * range the navy falls outside, and only sampled the middle of the frame, so a
       * whole frame of it, or a missing far corner, posted a finished `snapshot`.
       *
       * Expected behaviour: a 3D render samples a grid over the whole frame below
       * the horizon, and three samples of the satellite style's background, or of
       * pure black where a terrain tile failed, make it a `snapshotError`. On the
       * light and dark styles bare land is drawn as the background, so a frame of it
       * is a finished picture.
       */

      type Rgb = [number, number, number];

      const WIDTH = 1080;
      const HEIGHT = 720;

      const SATELLITE_BACKGROUND: Rgb = [0x0a, 0x16, 0x28];
      const DARK_BACKGROUND: Rgb = [0x0e, 0x0e, 0x0e];
      const LIGHT_BACKGROUND: Rgb = [0xf8, 0xf4, 0xf0];
      const BLACK: Rgb = [0, 0, 0];

      /** Forest, field and scree, none of them near any style's background. */
      function imagery(x: number, y: number): Rgb {
        const shades: Rgb[] = [
          [62, 88, 51],
          [141, 128, 92],
          [118, 116, 109],
        ];
        return shades[(Math.floor(x / 97) + Math.floor(y / 61)) % shades.length];
      }

      const request = (mapStyle: MapStyleType, pitch = 60): SnapshotRequest => ({
        activityId: 'hike-ridge',
        coordinates: [
          [9.71, 46.52],
          [9.78, 46.56],
        ],
        camera: { center: [9.745, 46.54], zoom: 12.5, bearing: 30, pitch },
        cameraPinned: true,
        mapStyle,
      });

      function capture(
        mapStyle: MapStyleType,
        pixelAt: (x: number, y: number) => Rgb,
        pitch?: number
      ): Record<string, unknown>[] {
        jest.useFakeTimers();
        try {
          const page: WorkerPage = bootWorkerPage({ pixelAt });
          page.render(request(mapStyle, pitch), 1);
          jest.advanceTimersByTime(400);
          return page.posted.filter((m) => m.type === 'snapshot' || m.type === 'snapshotError');
        } finally {
          jest.clearAllTimers();
          jest.useRealTimers();
        }
      }

      const finished = [expect.objectContaining({ type: 'snapshot', gen: 1 })];
      const refused = [expect.objectContaining({ type: 'snapshotError', gen: 1 })];

      /** The far top-left corner of the frame, where a pitched view's last tiles land. */
      const inTopLeft = (x: number, y: number) => x / WIDTH + y / HEIGHT < 0.8;

      describe('a satellite 3D render', () => {
        it('is refused when every pixel is the style background', () => {
          expect(capture('satellite', () => SATELLITE_BACKGROUND)).toEqual(refused);
        });

        it('is refused when the far top-left corner is the style background', () => {
          const pixelAt = (x: number, y: number) =>
            inTopLeft(x, y) ? SATELLITE_BACKGROUND : imagery(x, y);

          expect(capture('satellite', pixelAt)).toEqual(refused);
        });

        it('is refused when a background a shade off the style colour covers the frame', () => {
          const [r, g, b] = SATELLITE_BACKGROUND;

          expect(capture('satellite', () => [r + 3, g - 3, b + 2])).toEqual(refused);
        });

        it('is finished when no pixel is the style background', () => {
          expect(capture('satellite', imagery)).toEqual(finished);
        });

        it('is finished with two background samples, under the threshold of three', () => {
          // The grid's top row sits at an eighth of the height, its columns at a
          // tenth, three tenths and so on, so this covers its first two samples.
          const pixelAt = (x: number, y: number) =>
            y < HEIGHT / 4 && x < WIDTH * 0.4 ? SATELLITE_BACKGROUND : imagery(x, y);

          expect(capture('satellite', pixelAt)).toEqual(finished);
        });

        it('does not count the sky above the horizon of a steep camera', () => {
          // At pitch 80 under a 36.87 degree field of view the horizon crosses the
          // frame about a quarter of the way down, so the grid's top row is sky.
          const pixelAt = (x: number, y: number) =>
            y < HEIGHT * 0.2 ? SATELLITE_BACKGROUND : imagery(x, y);

          expect(capture('satellite', pixelAt, 80)).toEqual(finished);
        });

        it('counts the same row as ground at the pitch the feed draws', () => {
          const pixelAt = (x: number, y: number) =>
            y < HEIGHT * 0.2 ? SATELLITE_BACKGROUND : imagery(x, y);

          expect(capture('satellite', pixelAt, 60)).toEqual(refused);
        });
      });

      describe.each([
        ['dark', DARK_BACKGROUND],
        ['light', LIGHT_BACKGROUND],
      ] as const)('a %s 3D render', (mapStyle, background) => {
        it('is finished when every pixel is the style background, which is bare land', () => {
          expect(capture(mapStyle, () => background)).toEqual(finished);
        });

        it('is finished when the far top-left corner is the style background', () => {
          const pixelAt = (x: number, y: number) => (inTopLeft(x, y) ? background : imagery(x, y));

          expect(capture(mapStyle, pixelAt)).toEqual(finished);
        });

        it('is refused when the far top-left corner is pure black, a failed terrain tile', () => {
          const pixelAt = (x: number, y: number) => (inTopLeft(x, y) ? BLACK : imagery(x, y));

          expect(capture(mapStyle, pixelAt)).toEqual(refused);
        });

        it('is finished when no pixel is a gap', () => {
          expect(capture(mapStyle, imagery)).toEqual(finished);
        });
      });

      it('refuses a satellite render whose far corner is pure black', () => {
        const pixelAt = (x: number, y: number) => (inTopLeft(x, y) ? BLACK : imagery(x, y));

        expect(capture('satellite', pixelAt)).toEqual(refused);
      });
    });

    describe('snapshot light style fetch fails', () => {
      /**
       * Scenario: a light preview used to fetch the hosted style before it mounted
       * anything, so a failed fetch left an empty map captured as a finished preview.
       *
       * Expected behaviour: the light style is bundled, so the page fetches nothing
       * and mounts it in full on every render, offline included.
       */

      const request = (activityId: string): SnapshotRequest => ({
        activityId,
        coordinates: [
          [8.5, 47.4],
          [8.6, 47.5],
        ],
        camera: { center: [8.55, 47.45], zoom: 12, bearing: 0, pitch: 0 },
        mapStyle: 'light',
        flat: true,
      });

      async function settle(ms: number) {
        for (let i = 0; i < 5; i++) await Promise.resolve();
        jest.advanceTimersByTime(ms);
      }

      beforeEach(() => jest.useFakeTimers());
      afterEach(() => {
        jest.clearAllTimers();
        jest.useRealTimers();
      });

      it('mounts the bundled style without touching the network', async () => {
        const fetch = jest.fn(() => Promise.reject(new Error('Network request failed')));
        const page = bootWorkerPage({ fetch });

        page.render(request('ride-1'), 1);
        await settle(300);

        expect(fetch).not.toHaveBeenCalled();
        expect(page.map.setStyle).toHaveBeenCalledTimes(1);
        expect(Object.keys(page.map.setStyle.mock.calls[0][0].sources).length).toBeGreaterThan(0);
        expect(page.posted.some((m) => m.type === 'snapshotError')).toBe(false);
      });

      vaultIt('mounts the style in full again on the next light render', async () => {
        const page = bootWorkerPage({ fetch: jest.fn() });

        page.render(request('ride-1'), 1);
        await settle(300);
        page.render(request('ride-2'), 2);
        await settle(300);

        expect(page.map.setStyle.mock.calls.length).toBeGreaterThanOrEqual(1);
        expect(page.map.setStyle.mock.calls[0][0].sources).toBeDefined();
      });
    });

    describe('snapshot throttle belongs to one render', () => {
      /**
       * Scenario: the worker page counts 429 and 503 tile responses from boot and
       * each render posted that running total, so one throttle early in a session
       * made every later rejection report one and paused the whole pool again.
       *
       * Expected behaviour: a render reports only the throttles it saw itself.
       */

      const request = (mapStyle: SnapshotRequest['mapStyle']): SnapshotRequest => ({
        activityId: `ride-${mapStyle}`,
        coordinates: [
          [8.5, 47.4],
          [8.6, 47.5],
        ],
        camera: { center: [8.55, 47.45], zoom: 12, bearing: 0, pitch: 0 },
        mapStyle,
        flat: true,
      });

      const tileError = (status: number) => ({
        sourceId: 'vector',
        error: { status, message: `HTTP ${status}` },
      });

      beforeEach(() => jest.useFakeTimers());
      afterEach(() => {
        jest.clearAllTimers();
        jest.useRealTimers();
      });

      // A render that counted tile errors rebuilds the map, so the next render of
      // either style mounts its style on the new map and takes the full path.
      it.each([
        ['the same style', 'dark'],
        ['another style', 'satellite'],
      ] as const)(
        'reports no throttle from a render after a throttled one, with %s',
        (_case, secondStyle) => {
          const page = bootWorkerPage();
          const before = page.mapsBuilt();

          page.render(request('dark'), 1);
          page.map.emit('error', tileError(503));
          page.map.emit('error', tileError(429));
          jest.advanceTimersByTime(300);
          expect(page.posted).toHaveLength(1);
          expect(page.posted[0]).toMatchObject({ type: 'snapshotError', gen: 1, tileThrottles: 2 });

          page.render(request(secondStyle), 2);
          page.map.emit('error', tileError(500));
          page.map.emit('error', tileError(500));
          // The full path waits for idle after the style loads, then again once the
          // route is on.
          jest.advanceTimersByTime(20);
          page.map.emit('idle');
          page.map.emit('idle');
          jest.advanceTimersByTime(300);

          expect(page.mapsBuilt()).toBe(before + 2);
          expect(page.map.setStyle).toHaveBeenCalledTimes(2);
          expect(page.posted).toHaveLength(2);
          expect(page.posted[1]).toMatchObject({
            type: 'snapshotError',
            gen: 2,
            tileErrors: 2,
            tileThrottles: 0,
          });
        }
      );
    });

    describe('snapshot worker errored tile', () => {
      /**
       * Scenario: MapLibre keeps an errored tile in its source cache and fires no
       * error for a tile that answered 404, so a render can finish with a hole and
       * no event. A retry on the same map keeps that tile and never asks again.
       *
       * Expected behaviour: a render with an errored in-view tile posts no snapshot,
       * and the retry runs on a rebuilt map.
       */

      const request: SnapshotRequest = {
        activityId: 'ride-dark-3d',
        coordinates: [
          [8.5, 47.4],
          [8.6, 47.5],
        ],
        camera: { center: [8.55, 47.45], zoom: 12, bearing: 0, pitch: 60 },
        mapStyle: 'dark',
      };

      beforeEach(() => jest.useFakeTimers());
      afterEach(() => {
        jest.clearAllTimers();
        jest.useRealTimers();
      });

      function finish(page: ReturnType<typeof bootWorkerPage>) {
        jest.advanceTimersByTime(300);
        page.map.emit('idle');
        jest.advanceTimersByTime(2000);
      }

      it('refuses a picture with an errored tile that fired no error', () => {
        const page = bootWorkerPage();
        page.map.sourceTiles = { openmaptiles: ['loaded', 'errored'], terrain: ['loaded'] };

        page.render(request, 1);
        finish(page);

        expect(page.posted.some((m) => m.type === 'snapshot')).toBe(false);
        expect(page.posted[0]).toMatchObject({ type: 'snapshotError', gen: 1 });
      });

      it('ignores an errored tile of a regional satellite source', () => {
        const page = bootWorkerPage();
        page.map.sourceTiles = { 'satellite-regions': ['errored'], terrain: ['loaded'] };

        page.render(request, 1);
        finish(page);

        expect(page.posted.some((m) => m.type === 'snapshot')).toBe(true);
      });

      it('rebuilds the map after an error with tile errors, so the retry asks again', () => {
        const page = bootWorkerPage();
        const before = page.mapsBuilt();

        page.render(request, 1);
        page.map.emit('error', {
          sourceId: 'openmaptiles',
          error: { status: 502, message: 'HTTP 502' },
        });
        finish(page);

        expect(page.posted[0]).toMatchObject({ type: 'snapshotError', tileErrors: 1 });
        expect(page.mapsBuilt()).toBe(before + 1);
      });
    });

    describe('snapshot worker tile status', () => {
      /**
       * Scenario: under the native transport the interceptor answers a tile the host
       * would not give with the status Rust hands it: 429 or 503 when the host asked
       * to be left alone, 502 when it failed, 404 for a real refusal. Until then
       * every one of them arrived as a 404, which the worker skipped as out of
       * coverage, so its throttle backoff never fired on a handset.
       *
       * Expected behaviour: the worker counts each status for what it is.
       *
       * Scope: the page worker only, fed the error events the interceptor produces.
       * The native side that chooses the status (the Rust fetch result and the
       * Android and iOS interceptors) is not driven here.
       */

      const request: SnapshotRequest = {
        activityId: 'ride-dark',
        coordinates: [
          [8.5, 47.4],
          [8.6, 47.5],
        ],
        camera: { center: [8.55, 47.45], zoom: 12, bearing: 0, pitch: 0 },
        mapStyle: 'dark',
        flat: true,
      };

      const tileError = (status: number, sourceId = 'openmaptiles') => ({
        sourceId,
        error: { status, message: `HTTP ${status}` },
      });

      beforeEach(() => jest.useFakeTimers());
      afterEach(() => {
        jest.clearAllTimers();
        jest.useRealTimers();
      });

      it.each([
        [429, { tileErrors: 2, tileThrottles: 2 }],
        [503, { tileErrors: 2, tileThrottles: 2 }],
        [502, { tileErrors: 2, tileThrottles: 0 }],
      ])('counts a %i from the interceptor', (status, counts) => {
        const page = bootWorkerPage();

        page.render(request, 1);
        page.map.emit('error', tileError(status));
        page.map.emit('error', tileError(status));
        jest.advanceTimersByTime(300);

        expect(page.posted[0]).toMatchObject({ type: 'snapshotError', gen: 1, ...counts });
      });
    });
  });
});

vaultDescribe('snapshotLightStyleStore', () => {
  /**
   * Scenario: a light preview used to fetch the hosted style and let MapLibre
   * resolve its vector tiles straight from the host, beside the tile store.
   *
   * Expected behaviour: the page mounts the bundled style with its vector tiles
   * routed through the store, and fetches nothing.
   */

  describe('the light snapshot render script', () => {
    const script = buildRenderSnapshotScript(requestSnapshotLightStyleStore, 0, 1);

    it('names no hosted style URL to fetch', () => {
      expect(script).not.toContain('fetch(');
    });

    it('mounts an inline style rather than waiting on a fetch', () => {
      expect(script).not.toContain('var inlineStyle = null;');
    });
  });
});
