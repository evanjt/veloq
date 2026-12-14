import {
  buildRouteLayers,
  buildRouteSources,
  routeMapSpecs,
} from '@/features/routes/components/routeMapLayerSpecs';
import { deltaLineBands, type LineBand } from '@/features/maps/lib/deltaLineColor';
import { mapPalette } from '@/theme';
import { EFFORT_HIT_LAYER_ID } from '@/features/routes/lib/effortAtTap';
import { MAP_3D_SCALE } from '@/features/maps';
import { endpointCasingRadius } from '@/features/maps/lib/endpointLayers';
import { buildScrubLayers } from '@/features/routes/lib/scrubMarker';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub'),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

const empty = { type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection;

const palette = mapPalette('light');

const layers = (bands: LineBand[] | null) =>
  buildRouteLayers({
    palette,
    routeContext: false,
    fadedFilter: undefined,
    includeRoute: true,
    deltaBands: bands,
  });

const routeLine = (bands: LineBand[] | null) =>
  layers(bands).find((layer) => layer.id === 'route-line')!;

const layersFor = (shownDirection: 'forward' | 'reverse' | null) =>
  buildRouteLayers({
    palette,
    routeContext: false,
    fadedFilter: undefined,
    includeRoute: true,
    shownDirection,
  });

const direction = (shown: 'forward' | 'reverse' | null) =>
  layersFor(shown).find((layer) => layer.id === 'route-direction');

const args = { palette, routeContext: false, fadedFilter: undefined, includeRoute: true };

const widths = (terrain?: boolean) =>
  Object.fromEntries(
    buildRouteLayers({ ...args, ...(terrain === undefined ? {} : { terrain }) })
      .filter((layer) => layer.type === 'line')
      .map((layer) => [layer.id, (layer.paint as Record<string, unknown>)['line-width']])
  );

afterAll(settleVariants);

describe('routeMapDeltaLine', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  describe('route map delta line', () => {
    it('declares the route source with line metrics', () => {
      expect(buildRouteSources({}, empty).route).toMatchObject({ lineMetrics: true });
    });

    it('steps the line over line-progress in the base ramp while it is banded', () => {
      const bands = deltaLineBands([-4, 2], 100, 200, 'forward');
      const paint = routeLine(bands).paint as Record<string, unknown>;
      expect(paint['line-gradient']).toEqual([
        'step',
        ['line-progress'],
        palette.div['cool-2'],
        0.5,
        palette.div['warm-1'],
      ]);
      expect(paint['line-color']).toBeUndefined();
    });

    it('keeps the flat colour when nothing is banded', () => {
      const paint = routeLine(null).paint as Record<string, unknown>;
      expect(paint['line-color']).toBe(palette.route);
      expect(paint['line-gradient']).toBeUndefined();
    });

    it('dashes the stretches with no data in the muted colour, over the route', () => {
      const drawn = layers(null);
      const gap = drawn.find((layer) => layer.id === 'delta-gap-line')!;
      expect(gap.source).toBe('delta-gaps');
      expect(gap.paint).toMatchObject({ 'line-color': palette.muted, 'line-dasharray': [2, 2] });
      expect(drawn.indexOf(gap)).toBeGreaterThan(drawn.findIndex((l) => l.id === 'route-line'));
    });

    it('dashes them on the fullscreen map, which draws the route itself', () => {
      const fullscreen = buildRouteLayers({
        palette,
        routeContext: false,
        fadedFilter: undefined,
        includeRoute: false,
      });
      expect(fullscreen.some((layer) => layer.id === 'delta-gap-line')).toBe(true);
    });
  });
});

describe('routeMapDirection', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
  });

  /**
   * Scenario: the chart of a route is on one direction of it.
   *
   * Expected behaviour: the route map draws chevrons along the line, turned round for the reverse
   * direction and hidden when none is shown; a tap on an effort trace is hit-tested only when the
   * map reads efforts.
   */

  describe('route map direction and effort hits', () => {
    it('draws chevrons for the shown direction, turned for reverse, none when absent', () => {
      expect(direction('forward')?.layout?.['icon-rotate']).toBe(0);
      expect(direction('forward')?.paint?.['icon-opacity']).toBe(1);
      expect(direction('reverse')?.layout?.['icon-rotate']).toBe(180);
      expect(direction(null)?.paint?.['icon-opacity']).toBe(0);
    });

    it('hit-tests effort traces only when the map reads them', () => {
      const base = {
        routeCoords: [],
        routeLine: empty,
        fadedTraces: empty,
        highlightedTrace: empty,
        endpoints: empty,
        deltaGaps: empty,
        palette,
        fadedFilter: undefined,
        routeContext: false,
        deltaBands: null,
      };
      expect(routeMapSpecs({ ...base, effortsTappable: true }).interactiveLayers).toEqual([
        EFFORT_HIT_LAYER_ID,
      ]);
      expect(routeMapSpecs(base).interactiveLayers).toBeUndefined();
    });
  });
});

describe('routeMapTerrainWidths', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
  });

  /**
   * Scenario: the route screen's overlay lines are drawn over terrain.
   * Expected behaviour: every line width is the flat width times the terrain
   * scale, and a flat map is unchanged.
   */

  describe('route map line widths over terrain', () => {
    it('draws every line at the terrain scale of its flat width', () => {
      const flat = widths(false);
      const tilted = widths(true);
      expect(Object.keys(flat).length).toBeGreaterThan(3);
      for (const [id, width] of Object.entries(flat)) {
        expect(tilted[id]).toBeCloseTo((width as number) * MAP_3D_SCALE);
      }
    });

    it('draws the endpoint and scrub markers at the terrain scale', () => {
      const radius = (terrain: boolean, id: string) =>
        (
          buildRouteLayers({ ...args, terrain }).find((layer) => layer.id === id)!.paint as Record<
            string,
            unknown
          >
        )['circle-radius'];
      expect(radius(true, 'endpoint-border')).toBe(endpointCasingRadius(MAP_3D_SCALE));
      expect(radius(true, 'scrub-border')).toBe(
        (buildScrubLayers(palette, MAP_3D_SCALE)[0].paint as Record<string, unknown>)[
          'circle-radius'
        ]
      );
      expect(radius(false, 'endpoint-border')).toBe(endpointCasingRadius(1));
    });

    it('leaves the flat widths as they were when no flag is given', () => {
      expect(widths()).toEqual(widths(false));
      expect(widths(false)['route-line']).toBe(4);
    });
  });
});
