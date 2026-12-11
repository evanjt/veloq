import {
  visibleInsetScript,
  terrainVisibilityScript,
} from '@/features/maps/lib/htmlBuilders/shared';
import { buildSetCameraScript } from '@/features/maps/lib/htmlBuilders/mapSurface';
import { selectionCameraSpec } from '@/features/maps/lib/selectionFrame';
import { makePerspectiveMap, HEIGHT, WIDTH } from '../../__shared__/perspectiveMap';
import type { Inset, Pt } from '../../__shared__/perspectiveMap';
import vm from 'vm';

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
