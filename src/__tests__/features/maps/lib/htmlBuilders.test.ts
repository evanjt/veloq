import { mapPalette } from '@/theme';
import { MAP_3D_SCALE } from '@/features/maps/lib/mapLineWidths';
import {
  buildActivityLayers,
  type ActivityLayerInput,
} from '@/features/maps/lib/activityMapLayerSpecs';
import vm from 'vm';
import { surfaceRuntimeScript } from '@/features/maps/lib/htmlBuilders/mapSurfaceScripts';
import {
  buildSetStyleScript,
  type MapLayerSpec,
  type MapRasterSourceSpec,
  type MapSurfaceHtmlConfig,
} from '@/features/maps/lib/htmlBuilders';
import { bootWorkerPage } from '@/__tests__/__shared__/snapshotWorkerPage';
import {
  visibleInsetScript,
  terrainVisibilityScript,
} from '@/features/maps/lib/htmlBuilders/shared';
import { buildSetCameraScript } from '@/features/maps/lib/htmlBuilders/mapSurface';
import { selectionCameraSpec } from '@/features/maps/lib/selectionFrame';
import {
  makePerspectiveMap,
  HEIGHT,
  WIDTH,
  type Inset,
  type Pt,
} from '@/__tests__/__shared__/perspectiveMap';

const SIZE_KEYS = ['line-width', 'circle-radius', 'circle-stroke-width'];

type Feature = Record<string, unknown>;

function evaluate(expression: unknown, feature: Feature): unknown {
  if (!Array.isArray(expression)) return expression;
  const [op, ...args] = expression as [string, ...unknown[]];
  const at = (value: unknown) => evaluate(value, feature);
  switch (op) {
    case 'get':
      return feature[args[0] as string];
    case '==':
      return at(args[0]) === at(args[1]);
    case 'case': {
      for (let i = 0; i + 1 < args.length; i += 2) {
        if (at(args[i])) return at(args[i + 1]);
      }
      return at(args[args.length - 1]);
    }
    default:
      throw new Error(`unknown expression operator ${op}`);
  }
}

const FEATURES: Feature[] = [{ id: 'chosen-section' }, { id: 'another-section' }];

function inputs(): ActivityLayerInput[] {
  const base: ActivityLayerInput = {
    palette: mapPalette('light'),
    overlayHasData: true,
    gradientActive: false,
    gradientLineExpression: null,
    hasSectionOverlays: true,
    highlightedSectionId: null,
    hasHighlightPoint: true,
    creationMode: true,
    hasUserLocation: true,
  };
  return [
    base,
    { ...base, highlightedSectionId: 'chosen-section' },
    {
      ...base,
      gradientActive: true,
      gradientLineExpression: ['interpolate', ['linear'], 0, 0, '#000'],
    },
  ];
}

const ENDPOINT_GLYPH = 'endpoint-icon';

function withoutSizes(layer: MapLayerSpec): MapLayerSpec {
  const paint = { ...(layer.paint ?? {}) } as Record<string, unknown>;
  for (const key of SIZE_KEYS) delete paint[key];
  const layout = { ...(layer.layout ?? {}) } as Record<string, unknown>;
  if (layer.id === ENDPOINT_GLYPH) delete layout['icon-size'];
  return { ...layer, paint, layout };
}

const config: MapSurfaceHtmlConfig = {
  style: 'light',
  camera: { center: [7.448, 46.949], zoom: 12 },
  interaction: { scroll: true, zoom: true, rotate: true, pitch: false },
  devicePixelRatio: 2,
  reduceMotion: false,
  regionChangeThrottleMs: 100,
};

const TILES = 'tiles.example/heat/{z}/{x}/{y}';

type FakeRaster = { tiles: string[]; setTiles: (tiles: string[]) => void };

type FakeLayer = { id: string; source: string };

function openPage() {
  const sources = new Map<string, FakeRaster>();
  const layers = new Map<string, FakeLayer>();
  const logs: string[] = [];
  const map = {
    getSource: (id: string) => sources.get(id),
    addSource: (id: string, definition: { tiles: string[] }) => {
      const source: FakeRaster = {
        tiles: definition.tiles,
        setTiles: (tiles: string[]) => {
          source.tiles = tiles;
        },
      };
      sources.set(id, source);
    },
    removeSource: (id: string) => {
      sources.delete(id);
    },
    getLayer: (id: string) => layers.get(id),
    addLayer: (definition: FakeLayer) => {
      if (!sources.has(definition.source)) throw new Error(`no source ${definition.source}`);
      layers.set(definition.id, definition);
    },
    removeLayer: (id: string) => {
      layers.delete(id);
    },
    setLayoutProperty: () => {},
    setPaintProperty: () => {},
    setFilter: () => {},
  };
  const window: Record<string, unknown> = {
    map,
    _rn_log: (message: string) => logs.push(message),
  };
  const context = vm.createContext({ window, setTimeout, clearTimeout, console });
  vm.runInContext(surfaceRuntimeScript(config), context);
  const veloq = window._veloq as { ready: boolean; apply: (patch: object) => void };
  veloq.ready = true;
  return { map, layers, logs, apply: veloq.apply };
}

const raster = (tiles: string, tileSize = 256): MapRasterSourceSpec => ({
  kind: 'raster',
  tiles: [tiles],
  tileSize,
});

const HEAT_LAYER: MapLayerSpec = { id: 'heat-layer', type: 'raster', source: 'heat-tiles' };

function recordingMap(terrainOn: boolean) {
  const calls: string[] = [];
  let terrain: unknown = terrainOn ? { source: 'terrain' } : null;
  const map = {
    getTerrain: () => terrain,
    setTerrain: (next: unknown) => {
      terrain = next;
      calls.push(`setTerrain(${JSON.stringify(next)})`);
    },
    setStyle: () => calls.push('setStyle'),
    once: () => {},
  };
  return { map, calls };
}

function runSwap(script: string, terrainOn: boolean): string[] {
  const { map, calls } = recordingMap(terrainOn);
  const win = { map, _routeCoords: [] as number[][], _veloq: { rehydrate: () => {} } };
  new Function('window', 'fetch', script)(win, () => new Promise(() => {}));
  return calls;
}

const swaps: [string, string][] = [['map surface', buildSetStyleScript('satellite')]];

const INSET: Inset = { top: 12, right: 12, bottom: 12, left: 12 };

interface FitPage {
  _veloqFitInset: (
    points: Pt[],
    inset: Inset,
    duration: number,
    options?: { bearing?: number; maxZoom?: number }
  ) => void;
}

function loadPage(map: ReturnType<typeof makePerspectiveMap>['map']): FitPage {
  const page = { map } as unknown as FitPage;
  new Function('window', visibleInsetScript())(page);
  return page;
}

function spanOf(
  map: ReturnType<typeof makePerspectiveMap>['map'],
  points: Pt[]
): { x: [number, number]; y: [number, number] } {
  const screen = points.map((p) => map.project(p));
  const xs = screen.map((p) => p.x);
  const ys = screen.map((p) => p.y);
  return { x: [Math.min(...xs), Math.max(...xs)], y: [Math.min(...ys), Math.max(...ys)] };
}

function line(from: Pt, to: Pt, count: number): Pt[] {
  return Array.from({ length: count }, (_, i) => [
    from[0] + ((to[0] - from[0]) * i) / (count - 1),
    from[1] + ((to[1] - from[1]) * i) / (count - 1),
  ]);
}

function expectInsideInset(span: ReturnType<typeof spanOf>) {
  expect(span.x[0]).toBeGreaterThanOrEqual(INSET.left - 0.5);
  expect(span.x[1]).toBeLessThanOrEqual(WIDTH - INSET.right + 0.5);
  expect(span.y[0]).toBeGreaterThanOrEqual(INSET.top - 0.5);
  expect(span.y[1]).toBeLessThanOrEqual(HEIGHT - INSET.bottom + 0.5);
}

function reachesInset(span: ReturnType<typeof spanOf>): boolean {
  const width = span.x[1] - span.x[0];
  const height = span.y[1] - span.y[0];
  return (
    Math.abs(width - (WIDTH - INSET.left - INSET.right)) <= 2 ||
    Math.abs(height - (HEIGHT - INSET.top - INSET.bottom)) <= 2
  );
}

type Camera = { center: [number, number]; zoom: number; bearing: number; pitch: number };

function load(): (...args: unknown[]) => Camera {
  const sandbox: { window: Record<string, unknown>; Math: Math } = { window: {}, Math };
  vm.createContext(sandbox);
  vm.runInContext(terrainVisibilityScript(), sandbox);
  return sandbox.window._pickUnhiddenCamera as (...args: unknown[]) => Camera;
}

describe('htmlBuilders', () => {
  describe('activityMapTerrainParity', () => {
    /**
     * Scenario: the activity map enters 3D with a section highlighted, the matched route, the
     * scrub highlight, the location dot and section creation all drawn. 3D is the same map tilted
     * over terrain, so its layers come from the same builder with terrain on.
     *
     * Expected behaviour: terrain on and off give the same layers in the same order with the same
     * sources, filters, layout, colours, opacities and dashes. Every line width, circle radius and
     * ring width is the flat one times `MAP_3D_SCALE`, highlighted or not.
     */

    /** The paint keys a 3D page draws at `MAP_3D_SCALE`. */

    /** Reads the expressions these layers size with. Any other operator throws, so it cannot pass. */

    /** The endpoint glyph is drawn inside its disc, so it takes the disc's scale. */

    /** A layer with its sized paint taken out, which is all terrain may not touch. */

    describe.each(inputs().map((input, index) => [index, input] as const))(
      'the activity map in 3D draws the 2D layers (input %i)',
      (_index, input) => {
        const flat = buildActivityLayers({ ...input, terrain: false });
        const tilted = buildActivityLayers({ ...input, terrain: true });

        it('in the same order, with everything but sizes unchanged', () => {
          expect(tilted.map((layer) => layer.id)).toEqual(flat.map((layer) => layer.id));
          expect(tilted.map(withoutSizes)).toEqual(flat.map(withoutSizes));
        });

        vaultIt('with every width and radius at the 3D scale, highlighted or not', () => {
          let compared = 0;
          flat.forEach((layer, index) => {
            const flatPaint = (layer.paint ?? {}) as Record<string, unknown>;
            const tiltedPaint = (tilted[index]!.paint ?? {}) as Record<string, unknown>;
            for (const key of SIZE_KEYS) {
              if (!(key in flatPaint)) {
                expect(key in tiltedPaint).toBe(false);
                continue;
              }
              for (const feature of FEATURES) {
                const flatSize = evaluate(flatPaint[key], feature) as number;
                const tiltedSize = evaluate(tiltedPaint[key], feature) as number;
                expect(typeof flatSize).toBe('number');
                expect(tiltedSize).toBeCloseTo(flatSize * MAP_3D_SCALE, 9);
                compared += 1;
              }
            }
          });
          expect(compared).toBeGreaterThan(0);
        });

        vaultIt('with the endpoint glyph scaled with its disc', () => {
          const glyph = (layers: MapLayerSpec[]) =>
            layers.find((layer) => layer.id === ENDPOINT_GLYPH)!.layout!['icon-size'] as number;
          expect(glyph(tilted)).toBeCloseTo(glyph(flat) * MAP_3D_SCALE, 9);
        });
      }
    );

    describe('the activity map layers without terrain', () => {
      it('are the flat layers whether terrain is absent or false', () => {
        const [input] = inputs();
        expect(buildActivityLayers({ ...input!, terrain: false })).toEqual(
          buildActivityLayers(input!)
        );
      });
    });
  });

  /**
   * Scenario: a raster tile pass finishes while the map is open. The source's
   * tile URL gains a version query, and the layer that draws it is not sent
   * again, since its JSON did not change.
   *
   * Expected behaviour: the layer stays on the map through the URL change. The
   * new tile list is set on the live source, and a source the page has to
   * rebuild gets its layers back.
   */

  /** A map that refuses a layer whose source is missing, as MapLibre does. */

  describe('a raster source whose tile URL moves', () => {
    it('keeps its layer, and sets the new tile list on the live source', () => {
      const page = openPage();
      page.apply({ sources: { 'heat-tiles': raster(TILES) }, layers: [HEAT_LAYER] });

      page.apply({ sources: { 'heat-tiles': raster(`${TILES}?v=1`) } });

      expect(page.layers.has('heat-layer')).toBe(true);
      expect(page.map.getSource('heat-tiles')?.tiles).toEqual([`${TILES}?v=1`]);
      expect(page.logs).toEqual([]);
    });

    vaultIt('keeps its layer through a second pass', () => {
      const page = openPage();
      page.apply({ sources: { 'heat-tiles': raster(TILES) }, layers: [HEAT_LAYER] });
      page.apply({ sources: { 'heat-tiles': raster(`${TILES}?v=1`) } });

      page.apply({ sources: { 'heat-tiles': raster(`${TILES}?v=2`) } });

      expect(page.layers.has('heat-layer')).toBe(true);
      expect(page.map.getSource('heat-tiles')?.tiles).toEqual([`${TILES}?v=2`]);
      expect(page.logs).toEqual([]);
    });

    it('gets its layer back when a change of tile size forces the source to be rebuilt', () => {
      const page = openPage();
      page.apply({ sources: { 'heat-tiles': raster(TILES, 256) }, layers: [HEAT_LAYER] });

      page.apply({ sources: { 'heat-tiles': raster(TILES, 512) } });

      expect(page.map.getSource('heat-tiles')).toBeDefined();
      expect(page.layers.has('heat-layer')).toBe(true);
      expect(page.logs).toEqual([]);
    });
  });

  describe('styleSwapClearsTerrain', () => {
    /**
     * Scenario: a page with terrain on swaps to a style with another sprite or
     * glyph set. The renderer builds a new style, which has no projection until
     * it loads, and a frame drawn in between runs the old terrain's depth pass
     * against it and throws from inside the renderer.
     *
     * Expected behaviour: every page's swap clears terrain before it sets the
     * style, and leaves terrain alone when none is on.
     */

    /** A map that records the order of its terrain and style calls. */

    describe.each(swaps)('the %s style swap', (_name, script) => {
      it('clears terrain before it sets the style', () => {
        expect(runSwap(script, true)).toEqual(['setTerrain(null)', 'setStyle']);
      });

      it('leaves terrain alone when none is on', () => {
        expect(runSwap(script, false)).toEqual(['setStyle']);
      });
    });

    describe('the snapshot worker style swap', () => {
      const request = {
        activityId: 'kayak-loop',
        coordinates: [
          [8.5, 47.4],
          [8.6, 47.5],
        ] as [number, number][],
        camera: { center: [8.55, 47.45] as [number, number], zoom: 12, bearing: 0, pitch: 60 },
        mapStyle: 'satellite' as const,
        routeColor: '#2a9d8f',
      };

      it('clears terrain before it sets the style', () => {
        const page = bootWorkerPage();
        page.map.getTerrain.mockReturnValue({ source: 'terrain' });

        page.render(request, 1);

        expect(page.map.setTerrain).toHaveBeenCalledWith(null);
        expect(page.map.setStyle).toHaveBeenCalledTimes(1);
        expect(page.map.setTerrain.mock.invocationCallOrder[0]).toBeLessThan(
          page.map.setStyle.mock.invocationCallOrder[0]
        );
      });

      it('leaves terrain alone when none is on', () => {
        const page = bootWorkerPage();

        page.render(request, 1);

        expect(page.map.setTerrain).not.toHaveBeenCalled();
        expect(page.map.setStyle).toHaveBeenCalledTimes(1);
      });
    });
  });
});

describe('htmlBuildersShared', () => {
  describe('perspectiveFit', () => {
    describe('fit at the map pitch', () => {
      const northSouth: [Pt, Pt] = [
        [0, 0],
        [0, 1000],
      ];

      it('fills the frame less the inset with a pitched view of a straight route', () => {
        const { map } = makePerspectiveMap({ pitch: 60 });
        const page = loadPage(map);
        page._veloqFitInset(northSouth, INSET, 0);
        const span = spanOf(map, line(northSouth[0], northSouth[1], 50));
        expectInsideInset(span);
        expect(reachesInset(span)).toBe(true);
        expect(map.state.pitch).toBe(60);
      });

      it('gives the library fit at pitch 0, unchanged', () => {
        const { map } = makePerspectiveMap({ pitch: 0 });
        const expected = map.cameraForBounds(northSouth, { padding: INSET, bearing: 0 });
        const page = loadPage(map);
        page._veloqFitInset(northSouth, INSET, 0);
        expect(map.state.zoom).toBeCloseTo(expected.zoom, 9);
        const middle = map.unproject([WIDTH / 2, HEIGHT / 2]);
        expect(middle[0]).toBeCloseTo(0, 6);
        expect(middle[1]).toBeCloseTo(500, 6);
      });

      vaultIt('fits a route given as points tighter than its bounds corners', () => {
        const route = line([0, 800], [800, 0], 200);
        const corners: [Pt, Pt] = [
          [0, 0],
          [800, 800],
        ];

        const cornerMap = makePerspectiveMap({ pitch: 60 });
        loadPage(cornerMap.map)._veloqFitInset(corners, INSET, 0);

        const routeMap = makePerspectiveMap({ pitch: 60 });
        loadPage(routeMap.map)._veloqFitInset(route, INSET, 0);

        expect(routeMap.map.state.zoom).toBeGreaterThan(cornerMap.map.state.zoom + 0.1);
        const span = spanOf(routeMap.map, route);
        expectInsideInset(span);
        expect(reachesInset(span)).toBe(true);
      });

      vaultIt('keeps a route whose far end is raised inside the inset', () => {
        const elevation = (point: Pt) => 300 * Math.max(0, 1 - point[1] / 1000);
        const route = line(northSouth[0], northSouth[1], 200);
        const { map } = makePerspectiveMap({ pitch: 60, elevation });
        loadPage(map)._veloqFitInset(route, INSET, 0);
        expectInsideInset(spanOf(map, route));
      });

      it('keeps the camera above terrain that rises behind the view', () => {
        const elevation = (point: Pt) => (point[1] > 1100 ? 1000 : 0);
        const route = line(northSouth[0], northSouth[1], 200);
        const { map } = makePerspectiveMap({ pitch: 60, elevation });
        loadPage(map)._veloqFitInset(route, INSET, 0);
        const eye = map.getFreeCameraOptions().position;
        expect(eye.toAltitude()).toBeGreaterThan(map.queryTerrainElevation(eye.toLngLat()));
        expectInsideInset(spanOf(map, route));
      });

      vaultIt('turns to the requested bearing and fits the route at it', () => {
        const route = line([0, 0], [1000, 0], 100);
        const { map } = makePerspectiveMap({ pitch: 60 });
        loadPage(map)._veloqFitInset(route, INSET, 0, { bearing: 90 });
        expect(map.state.bearing).toBe(90);
        expectInsideInset(spanOf(map, route));
      });

      vaultIt('caps the fitted zoom at maxZoom', () => {
        const route = line([0, 0], [0, 10], 20);
        const { map } = makePerspectiveMap({ pitch: 60 });
        loadPage(map)._veloqFitInset(route, INSET, 0, { maxZoom: 13 });
        expect(map.state.zoom).toBeLessThanOrEqual(13 + 1e-9);
      });
    });

    describe('focus fit of a selection at the map pitch', () => {
      // A track that runs east, then turns north for the range a row picks: the range's bounds box is
      // far wider and taller on screen than the line once the view is tilted.
      const track: Pt[] = [...line([-600, 0], [0, 0], 30), ...line([0, 0], [600, 600], 80)];
      const picked = { kind: 'interval' as const, id: 'climb', range: { start: 30, end: 109 } };

      function focus(pitch: number) {
        const { map } = makePerspectiveMap({ pitch });
        const page = loadPage(map) as FitPage & { _veloqPadCamera: boolean };
        page._veloqPadCamera = true;
        const camera = selectionCameraSpec(picked, track, INSET);
        if (!camera) throw new Error('no camera');
        new Function('window', buildSetCameraScript(camera, 0))(page);
        return spanOf(map, track.slice(30, 110));
      }

      it('fills the frame less the inset with the picked range in 3D, not its bounds corners', () => {
        const span = focus(60);
        expectInsideInset(span);
        expect(reachesInset(span)).toBe(true);
      });

      vaultIt('fits the same range flat as the bounds fit does', () => {
        const span = focus(0);
        expectInsideInset(span);
        expect(reachesInset(span)).toBe(true);
      });
    });

    describe('focus fit when the terrain under the subject loads after the move', () => {
      const route = line([600, 400], [700, 520], 60);
      const ridge = (point: Pt) =>
        12 * Math.max(0, 1 - Math.hypot(point[0] - 650, point[1] - 460) / 400);

      function fitBeforeRelief() {
        let relief = false;
        const { map } = makePerspectiveMap({
          pitch: 60,
          elevation: (point) => (relief ? ridge(point) : 0),
        });
        const page = loadPage(map) as FitPage & { _veloqPadCamera: boolean };
        page._veloqPadCamera = true;
        const camera = selectionCameraSpec({ kind: 'section', id: 'climb' }, route, INSET);
        if (!camera) throw new Error('no camera');
        new Function('window', buildSetCameraScript(camera, 0))(page);
        return { map, load: () => ((relief = true), map.fire('idle')) };
      }

      it('frames the subject again once the relief under it has loaded', () => {
        const { map, load } = fitBeforeRelief();
        load();
        expectInsideInset(spanOf(map, route));
      });

      it('frames the subject once, whatever the number of idles that follow', () => {
        const { map, load } = fitBeforeRelief();
        load();
        const settled = { ...map.state };
        map.fire('idle');
        expect(map.state).toEqual(settled);
      });
    });
  });

  describe('terrain visibility camera pick', () => {
    const camera: Camera = { center: [7.0, 46.0], zoom: 12, bearing: 0, pitch: 60 };
    const coords = [
      [7.0, 46.0],
      [7.001, 46.001],
      [7.002, 46.002],
    ];
    const spans = [0.05, 0.05];

    // A ridge between the south eye and the route hides it from the request bearing only.
    function map(ridgeSouth: boolean) {
      return {
        transform: { fov: 36.87, height: 600 },
        queryTerrainElevation: ([, lat]: [number, number]) => (ridgeSouth && lat < 46.0 ? 3000 : 0),
      };
    }

    it('keeps the request centre on every turned candidate when there is no fit', () => {
      const pick = load();
      const result = pick(map(true), camera, coords, spans);
      expect(result.bearing).not.toBe(camera.bearing);
      expect(result.center).toEqual(camera.center);
    });
  });
});
