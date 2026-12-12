import {
  FULLSCREEN_INTERACTIVE_LAYER_IDS,
  buildFullscreenMatchedRouteLayers,
  buildFullscreenSectionLayers,
  buildActivityLayers,
  buildActivitySources,
  buildFullscreenSectionSources,
  type ActivitySourceInput,
} from '@/features/maps/lib/activityMapLayerSpecs';
import { mapTapTarget, SECTION_LINE_HIT_LAYER_ID } from '@/features/maps/lib/mapTapTarget';
import { mapPalette, colourIndexExpression, sectionNumberInk, type MapPalette } from '@/theme';
import vm from 'vm';
import {
  buildApplyScript,
  type MapSourceSpec,
  buildMapSurfaceHtml,
  buildRenderSnapshotScript,
  buildSnapshotWorkerHtml,
  type MapLayerSpec as MapLayerSpecMapPayloadSize,
  MapLayerSpec,
} from '@/features/maps/lib/htmlBuilders';
import { surfaceRuntimeScript } from '@/features/maps/lib/htmlBuilders/mapSurfaceScripts';
import type { MapSurfaceHtmlConfig } from '@/features/maps/lib/htmlBuilders/mapSurface';
import { createSurfacePatcher, growingLine } from '@/features/maps/lib/mapSurfacePatch';
import { nativeGeoUrl } from '@/features/maps/lib/tileTransport';
import { underPointKey } from '@/features/maps/lib/underPoint';
import { FfiUnderPointKind } from '@/__tests__/__shared__/veloqrsStub';
import { composeBaseMapLayers } from '@/features/maps/lib/baseMapLayers';
import { MAP_3D_SCALE } from '@/features/maps/lib/mapLineWidths';
import React from 'react';
import { render } from '@testing-library/react-native';
import { Circle, Rect } from 'react-native-svg';
import { buildRouteLayers } from '@/features/routes/components/routeMapLayerSpecs';
import {
  buildSectionLayers,
  buildSectionSources,
} from '@/features/routes/components/sectionMapLayerSpecs';
import { SECTION_END_ICON_ID, SECTION_START_ICON_ID } from '@/features/maps/lib/mapIcons';
import { TrackPreview, fitTrackToBox } from '@/shared/ui/TrackPreview';
import {
  buildUserLocationCollection,
  USER_LOCATION_SOURCE_ID,
  buildUserLocationLayers,
} from '@/features/maps/lib/userLocationLayer';
import {
  buildRegionalLayers,
  buildRegionalSources,
} from '@/features/maps/lib/regionalMapLayerSpecs';
import { buildEndpointLayers } from '@/features/maps/lib/endpointLayers';
import {
  sectionCreationLinePaint,
  sectionCreationMarkerPaint,
} from '@/features/maps/lib/sectionCreationPaint';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => require('@/__tests__/__shared__/veloqrsStub'),
  ])
);

const palette = mapPalette('light');

const hit = (layerId: string, properties: Record<string, unknown>) => ({
  layerId,
  id: null,
  properties,
  geometry: null,
});

const RIDE_POINTS = 21_600;

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

function rideLine(): GeoJSON.Feature {
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'LineString',
      coordinates: Array.from({ length: RIDE_POINTS }, (_, i) => [
        Number((6.6 + i * 0.000013).toFixed(6)),
        Number((46.5 + i * 0.000011).toFixed(6)),
      ]),
    },
  };
}

function activitySources(route: GeoJSON.Feature | GeoJSON.FeatureCollection | string) {
  return buildActivitySources({
    routeGeoJSON: route,
    overlayGeoJSON: EMPTY,
    consolidatedPortionsGeoJSON: EMPTY,
    sectionMarkersGeoJSON: EMPTY,
    highlightGeoJSON: {
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [0, 0] },
    },
    endpointsGeoJSON: EMPTY,
    sectionCreationLine: EMPTY,
    sectionCreationMarkers: EMPTY,
    userLocationGeoJSON: EMPTY,
  });
}

const layers = buildActivityLayers({
  palette: mapPalette('light'),
  overlayHasData: false,
  gradientActive: true,
  gradientLineExpression: [
    'interpolate',
    ['linear'],
    ['line-progress'],
    0,
    '#14B8A6',
    1,
    '#F59E0B',
  ],
  hasSectionOverlays: false,
  hasHighlightPoint: false,
  creationMode: false,
  hasUserLocation: false,
});

function mount(sources: Record<string, MapSourceSpec>) {
  const stringify = JSON.stringify;
  let stringified = 0;
  const spy = jest.spyOn(JSON, 'stringify').mockImplementation((...args) => {
    const out = stringify(...(args as Parameters<typeof stringify>));
    stringified += out?.length ?? 0;
    return out;
  });
  try {
    const { patch } = createSurfacePatcher().next({ sources, layers });
    return { patch, script: patch ? buildApplyScript(patch) : '', stringified };
  } finally {
    spy.mockRestore();
  }
}

const EMPTY_COLLECTION: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

function layersActivityMapLayerSpecs(overrides: Record<string, unknown> = {}) {
  return buildActivityLayers({
    palette,
    overlayHasData: true,
    gradientActive: false,
    gradientLineExpression: null,
    hasSectionOverlays: false,
    highlightedSectionId: null,
    hasHighlightPoint: false,
    creationMode: false,
    hasUserLocation: false,
    ...overrides,
  });
}

function layer(id: string, overrides: Record<string, unknown> = {}) {
  const found = layersActivityMapLayerSpecs(overrides).find((l) => l.id === id);
  if (!found) throw new Error(`no layer ${id}`);
  return found as { id: string; source: string; paint: Record<string, unknown> };
}

function fullscreenOrder(
  overrides: { hasSectionOverlays?: boolean; overlayHasData?: boolean } = {}
) {
  const { hasSectionOverlays = true, overlayHasData = true } = overrides;
  return composeBaseMapLayers({
    palette,
    underRouteLayers: buildFullscreenMatchedRouteLayers(overlayHasData, palette),
    overlayLayers: buildFullscreenSectionLayers(hasSectionOverlays, palette),
    userLocationLayers: [],
  }).map((l) => l.id);
}

function lineWidth(layers: MapLayerSpec[], id: string): number {
  const width = (layers.find((layer) => layer.id === id)?.paint as Record<string, unknown>)?.[
    'line-width'
  ];
  if (typeof width !== 'number') throw new Error(`no numeric line-width on ${id}`);
  return width;
}

const empty = { type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection;

const activityLayers = () =>
  buildActivityLayers({
    palette: mapPalette('light'),
    overlayHasData: false,
    gradientActive: false,
    gradientLineExpression: null,
    hasSectionOverlays: false,
    highlightedSectionId: null,
    hasHighlightPoint: false,
    creationMode: false,
    hasUserLocation: false,
  });

const routeLayers = () =>
  buildRouteLayers({
    palette: mapPalette('light'),
    routeContext: false,
    fadedFilter: undefined,
    includeRoute: true,
  });

const sectionLayers = () =>
  buildSectionLayers({
    palette: mapPalette('light'),
    shadowGeoJSON: empty,
    extensionGeoJSON: empty,
    sectionGeoJSON: empty,
    trimmedGeoJSON: empty,
    allTracesFeatureCollection: empty,
    highlightedLapGeoJSON: empty,
    highlightedTraceGeoJSON: empty,
    highlightedTraceFilter: undefined,
    hasAllTraces: false,
    endpoints: empty,
    sectionContext: false,
    trimRange: null,
    hasExtension: false,
    showExtensionAndSection: true,
    trimCasingWidth: 5,
    trimLineWidth: 4,
    traceCasingWidth: 5,
    traceLineWidth: 4,
    deltaBands: null,
    deltaGapsGeoJSON: empty,
  } as unknown as Parameters<typeof buildSectionLayers>[0]);

const paint = (layers: { id: string; paint?: unknown }[], id: string) =>
  layers.find((l) => l.id === id)!.paint as Record<string, unknown>;

const FIX: [number, number] = [7.5, 46.5];

function activitySourcesActivityMapLayerSpecs(userLocation: [number, number] | null) {
  return buildActivitySources({
    routeGeoJSON: EMPTY,
    overlayGeoJSON: EMPTY,
    consolidatedPortionsGeoJSON: EMPTY,
    sectionMarkersGeoJSON: EMPTY,
    highlightGeoJSON: {
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [0, 0] },
    },
    endpointsGeoJSON: EMPTY,
    sectionCreationLine: EMPTY,
    sectionCreationMarkers: EMPTY,
    userLocationGeoJSON: buildUserLocationCollection(userLocation),
  });
}

function activityLayersInlineMapLocationDot(hasUserLocation: boolean) {
  return buildActivityLayers({
    palette: mapPalette('light'),
    overlayHasData: false,
    gradientActive: false,
    gradientLineExpression: null,
    hasSectionOverlays: false,
    hasHighlightPoint: false,
    creationMode: false,
    hasUserLocation,
  });
}

const sectionInput = {
  sectionGeoJSON: EMPTY,
  deltaGapsGeoJSON: EMPTY,
  trimmedGeoJSON: EMPTY,
  shadowGeoJSON: EMPTY,
  extensionGeoJSON: EMPTY,
  allTracesFeatureCollection: EMPTY,
  hasAllTraces: false,
  highlightedTraceFilter: undefined,
  highlightedTraceGeoJSON: EMPTY,
  highlightedLapGeoJSON: EMPTY,
  endpoints: EMPTY,
  sectionContext: false,
  trimRange: null,
  hasExtension: false,
  showExtensionAndSection: true,
  trimCasingWidth: 5,
  trimLineWidth: 4,
  traceCasingWidth: 5,
  traceLineWidth: 4,
};

function dotOpacities(layers: { id: string; paint?: unknown }[]) {
  return layers
    .filter((l) => l.id.startsWith('user-location'))
    .map((l) => (l.paint as Record<string, unknown>)['circle-opacity']);
}

const BASES = ['light', 'dark', 'satellite'] as const;

const emptyMapLineRoles: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

function paintMapLineRoles(layers: MapLayerSpec[], id: string): Record<string, unknown> {
  const layer = layers.find((l) => l.id === id);
  if (!layer) throw new Error(`no layer ${id}`);
  return (layer.paint ?? {}) as Record<string, unknown>;
}

function activity(palette: MapPalette, highlightedSectionId: string | null) {
  return buildActivityLayers({
    palette,
    overlayHasData: true,
    gradientActive: false,
    gradientLineExpression: null,
    hasSectionOverlays: true,
    highlightedSectionId,
    hasHighlightPoint: true,
    creationMode: true,
    hasUserLocation: true,
  });
}

function section(palette: MapPalette, sectionContext = false) {
  return buildSectionLayers({
    palette,
    shadowGeoJSON: emptyMapLineRoles,
    extensionGeoJSON: emptyMapLineRoles,
    sectionGeoJSON: emptyMapLineRoles,
    trimmedGeoJSON: emptyMapLineRoles,
    allTracesFeatureCollection: emptyMapLineRoles,
    highlightedLapGeoJSON: emptyMapLineRoles,
    highlightedTraceGeoJSON: emptyMapLineRoles,
    highlightedTraceFilter: ['==', 'id', 'a'],
    hasAllTraces: true,
    endpoints: emptyMapLineRoles,
    sectionContext,
    trimRange: { start: 0, end: 1 },
    hasExtension: true,
    showExtensionAndSection: true,
    trimCasingWidth: 5,
    trimLineWidth: 4,
    traceCasingWidth: 5,
    traceLineWidth: 4,
    deltaBands: null,
    deltaGapsGeoJSON: emptyMapLineRoles,
  } as unknown as Parameters<typeof buildSectionLayers>[0]);
}

const PREVIEW_POINTS = 100;

const MARKERS = 500;

const ROUTES = 62;

const ROUTE_LINE_POINTS = 58_660;

function track(count: number, seed = 0): [number, number][] {
  return Array.from({ length: count }, (_, i) => [
    Number((6.6 + i * 0.000013 + seed * 0.0007).toFixed(6)),
    Number((46.5 + i * 0.000011 - seed * 0.0005).toFixed(6)),
  ]);
}

function lineCollection(coordinates: [number, number][]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } }],
  };
}

function markers(): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: track(MARKERS).map((coordinates, i) => ({
      type: 'Feature',
      properties: { id: `ride-${i}`, sportType: 'Ride' },
      geometry: { type: 'Point', coordinates },
    })),
  };
}

function routeLines(): GeoJSON.FeatureCollection {
  const perRoute = Math.floor(ROUTE_LINE_POINTS / ROUTES);
  return {
    type: 'FeatureCollection',
    features: Array.from({ length: ROUTES }, (_, i) => {
      const count = i === ROUTES - 1 ? ROUTE_LINE_POINTS - perRoute * (ROUTES - 1) : perRoute;
      return {
        type: 'Feature',
        properties: { id: `loop-${i}` },
        geometry: { type: 'LineString', coordinates: track(count, i) },
      };
    }),
  };
}

function distinctDataLength(sources: Record<string, MapSourceSpec>): number {
  const seen = new Set<unknown>();
  let length = 0;
  for (const spec of Object.values(sources)) {
    if (spec.kind !== 'geojson' || seen.has(spec.data)) continue;
    seen.add(spec.data);
    length += JSON.stringify(spec.data).length;
  }
  return length;
}

function mountActivityMapLayerSpecs(
  sources: Record<string, MapSourceSpec>,
  layers: MapLayerSpecMapPayloadSize[]
) {
  const stringify = JSON.stringify;
  let stringified = 0;
  const spy = jest.spyOn(JSON, 'stringify').mockImplementation((...args) => {
    const out = stringify(...(args as Parameters<typeof stringify>));
    stringified += out?.length ?? 0;
    return out;
  });
  try {
    const { patch } = createSurfacePatcher().next({ sources, layers });
    const script = patch ? buildApplyScript(patch) : '';
    return { script: script.length, stringified };
  } finally {
    spy.mockRestore();
  }
}

function activitySpecs(route: GeoJSON.FeatureCollection, gradientActive: boolean) {
  const sources = buildActivitySources({
    routeGeoJSON: route,
    overlayGeoJSON: EMPTY,
    consolidatedPortionsGeoJSON: EMPTY,
    sectionMarkersGeoJSON: EMPTY,
    highlightGeoJSON: {
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [0, 0] },
    },
    endpointsGeoJSON: EMPTY,
    sectionCreationLine: EMPTY,
    sectionCreationMarkers: EMPTY,
    userLocationGeoJSON: EMPTY,
  });
  const layers = buildActivityLayers({
    palette: mapPalette('light'),
    overlayHasData: false,
    gradientActive,
    gradientLineExpression: gradientActive
      ? ['interpolate', ['linear'], ['line-progress'], 0, '#14B8A6', 1, '#F59E0B']
      : null,
    hasSectionOverlays: false,
    hasHighlightPoint: false,
    creationMode: false,
    hasUserLocation: false,
  });
  return { sources, layers };
}

function regionalSpecs() {
  const sources = buildRegionalSources({
    markersGeoJSON: markers(),
    sectionsGeoJSON: EMPTY,
    routesGeoJSON: routeLines(),
    userLocationGeoJSON: EMPTY,
    routeGeoJSON: EMPTY,
    spiderPointsGeoJSON: EMPTY,
    spiderLinesGeoJSON: EMPTY,
    heatmapEnabled: false,
    heatmapBase: 'light',
  });
  const layers = buildRegionalLayers({
    palette: mapPalette('light'),
    showActivities: true,
    showSections: true,
    showRoutes: true,
    showHeatmap: false,
    heatmapEnabled: false,
    hasSpider: false,
    hasUserLocation: false,
    hasRouteData: true,
    selectedActivityId: null,
    selectedSectionId: null,
    routeColor: '#14B8A6',
  });
  return { sources, layers };
}

const layerLength = (layers: MapLayerSpecMapPayloadSize[]) => JSON.stringify(layers).length;

afterAll(settleVariants);

describe('activityMapLayerSpecs', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: a tap in the fullscreen map lands on a section line or the matched route.
   *
   * Expected behaviour: both layers are hit-tested, exist in the fullscreen layer lists, and a hit
   * on either resolves to the section or route it draws.
   */

  describe('fullscreen tap targets', () => {
    it('hit-tests only layers the fullscreen map draws, lines included', () => {
      const drawn = [
        ...buildFullscreenSectionLayers(true, palette),
        ...buildFullscreenMatchedRouteLayers(true, palette),
      ].map((layer) => layer.id);

      expect(FULLSCREEN_INTERACTIVE_LAYER_IDS).toEqual(
        expect.arrayContaining([
          'fullscreen-pr-icon',
          'fullscreen-portion-line',
          'fullscreen-overlay-line',
        ])
      );
      for (const id of FULLSCREEN_INTERACTIVE_LAYER_IDS) expect(drawn).toContain(id);
    });

    it('maps a fullscreen section line to its section', () => {
      expect(mapTapTarget([hit('fullscreen-portion-line', { id: 's2' })])).toEqual({
        kind: 'section',
        id: 's2',
      });
    });

    it('maps the fullscreen route overlay to its route', () => {
      expect(mapTapTarget([hit('fullscreen-overlay-line', { routeId: 'r7' })])).toEqual({
        kind: 'route',
        id: 'r7',
      });
    });
  });

  describe('trackUrlSource', () => {
    /**
     * Scenario: the activity map's line was decoded on the JS thread, rebuilt as
     * GeoJSON, stringified by the surface patcher and again by the injected
     * script, so a three-hour ride put about two million characters through
     * `JSON.stringify` on every mount. The engine answers the same line at a
     * `veloq-geo` URL on the page's own origin.
     *
     * Expected behaviour: a GeoJSON source can name that URL. The patcher compares
     * it by value, the page hands it to MapLibre as it is, and a mount whose line
     * is a URL stringifies a few kilobytes rather than the track.
     */

    /** A three-hour ride at one point a second. */

    /** Every character `JSON.stringify` produced for a first render, and the script it sent. */

    describe('the activity map line as a URL', () => {
      const url = nativeGeoUrl('track', 'i9001', 0);

      vaultIt('names the engine URL as the route source, on a lineMetrics source', () => {
        const route = activitySources(url).route;

        expect(route).toEqual({ kind: 'geojson', data: url, lineMetrics: true });
        expect(route.kind === 'geojson' && route.data).toMatch(/veloq-geo\/track\/i9001\?v=0$/);
      });

      vaultIt('stringifies a few kilobytes on mount where the inline ride costs the track', () => {
        const inline = mount(activitySources(rideLine()));
        const byUrl = mount(activitySources(url));

        expect(inline.stringified).toBeGreaterThan(400_000);
        expect(byUrl.stringified).toBeLessThan(50_000);
        expect(byUrl.script).toContain(JSON.stringify(url));
      });

      it('keeps a stream-only line inline with every position', () => {
        const line = rideLine();
        const { patch, script } = mount(activitySources(line));
        const route = patch?.sources?.route;

        expect(route && route.kind === 'geojson' && route.data).toBe(line);
        expect(line.geometry.type === 'LineString' && line.geometry.coordinates.length).toBe(
          RIDE_POINTS
        );
        expect(script).toContain(JSON.stringify(line.geometry));
      });
    });

    describe('the patcher with a URL source', () => {
      it('leaves a fresh wrapper around the same URL unsent, and sends a moved one', () => {
        const patcher = createSurfacePatcher();
        const spec = (v: number): MapSourceSpec => ({
          kind: 'geojson',
          data: nativeGeoUrl('track', 'i9001', v),
          lineMetrics: true,
        });

        expect(patcher.next({ sources: { route: spec(0) }, layers: [] }).patch?.sources).toEqual({
          route: spec(0),
        });
        expect(patcher.next({ sources: { route: spec(0) }, layers: [] }).patch).toBeNull();
        expect(patcher.next({ sources: { route: spec(1) }, layers: [] }).patch?.sources).toEqual({
          route: spec(1),
        });
      });

      vaultIt('never treats a URL as a growing line', () => {
        expect(
          growingLine({
            kind: 'geojson',
            data: 'https://veloq.fit/veloq-geo/track/a',
            growing: true,
          })
        ).toBeNull();
      });
    });

    describe('the page with a URL source', () => {
      const config: MapSurfaceHtmlConfig = {
        style: 'light',
        camera: { center: [7.448, 46.949], zoom: 12 },
        interaction: { scroll: true, zoom: true, rotate: true, pitch: false },
        devicePixelRatio: 2,
        regionChangeThrottleMs: 100,
        reduceMotion: false,
      };

      function runPage() {
        const sources: Record<string, { setData: jest.Mock }> = {};
        const addSource = jest.fn((id: string) => {
          sources[id] = { setData: jest.fn() };
        });
        const map = {
          addSource,
          getSource: (id: string) => sources[id],
          getLayer: () => undefined,
          removeSource: jest.fn(),
          hasImage: () => true,
        };
        const window: Record<string, unknown> = { map, _rn_log: jest.fn() };
        const context = vm.createContext({ window, setTimeout, clearTimeout, console });
        vm.runInContext(surfaceRuntimeScript(config), context);
        const veloq = window._veloq as { ready: boolean; apply: (patch: unknown) => void };
        veloq.ready = true;
        return { veloq, addSource, sources };
      }

      it('adds the source with the URL, then sets a new URL as its data', () => {
        const { veloq, addSource, sources } = runPage();
        const first = nativeGeoUrl('track', 'i9001', 0);
        const second = nativeGeoUrl('track', 'i9001', 1);

        // A first patch carries the image list, as the patcher's always does.
        veloq.apply({
          images: [],
          sources: { route: { kind: 'geojson', data: first, lineMetrics: true } },
        });
        expect(addSource).toHaveBeenCalledWith('route', {
          type: 'geojson',
          data: first,
          lineMetrics: true,
        });

        veloq.apply({ sources: { route: { kind: 'geojson', data: second, lineMetrics: true } } });
        expect(addSource).toHaveBeenCalledTimes(1);
        expect(sources.route.setData).toHaveBeenCalledWith(second);
      });
    });

    describe('the traces under a tap as a URL', () => {
      vaultIt('names the tap, the zoom and the group, with the revision as the query', () => {
        const key = underPointKey(46.2, 7.35, 14, { kind: FfiUnderPointKind.Route, id: 'route-9' });

        expect(nativeGeoUrl('under-point', key, 3)).toMatch(
          /veloq-geo\/under-point\/46200000_7350000_14_route_route-9\?v=3$/
        );
      });

      vaultIt(
        'names a section by its own prefix, so a section and a route of one id differ',
        () => {
          const section = underPointKey(46.2, 7.35, 14, {
            kind: FfiUnderPointKind.Section,
            id: 'a_1',
          });
          const route = underPointKey(46.2, 7.35, 14, { kind: FfiUnderPointKind.Route, id: 'a_1' });

          expect(section).toBe('46200000_7350000_14_section_a_1');
          expect(route).toBe('46200000_7350000_14_route_a_1');
          expect(nativeGeoUrl('under-point', section, 2)).toMatch(
            /veloq-geo\/under-point\/46200000_7350000_14_section_a_1\?v=2$/
          );
        }
      );

      vaultIt('names the activities in no route by an underscore', () => {
        const key = underPointKey(-33.871234, 151.204567, 12, { kind: FfiUnderPointKind.NoRoute });

        expect(key).toBe('-33871234_151204567_12__');
        expect(nativeGeoUrl('under-point', key, 0)).toMatch(
          /veloq-geo\/under-point\/-33871234_151204567_12__\?v=0$/
        );
      });
    });
  });
});

vaultDescribe('activityMapLayerSpecs', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  describe('activityMapLayerSpecs', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
    });

    describe('activityMapOverlayLine', () => {
      /**
       * Scenario: on the activity Route tab the matched route is drawn under the
       * activity track. At 5px and half opacity, in the same cyan the selected trace
       * uses, it disappeared into satellite terrain and into the green track above it.
       *
       * Expected behaviour: the matched route is context, drawn opaque in the base's
       * muted colour with no casing, and wider than the activity line drawn over it,
       * so a margin of it shows on either side of the track.
       */

      describe('matched route overlay', () => {
        it('colours the matched route as context, not as the subject or a selection', () => {
          expect(layer('overlay-line').paint['line-color']).toBe(palette.muted);
          expect(layer('overlay-line').paint['line-color']).not.toBe(palette.route);
          expect(layer('overlay-line').paint['line-color']).not.toBe(palette.ink);
        });

        it('draws no casing under the matched route, as context carries none', () => {
          expect(layersActivityMapLayerSpecs().some((l) => l.id === 'overlay-casing')).toBe(false);
        });

        it('draws the matched route wider than the activity line above it', () => {
          const overlay = layer('overlay-line').paint['line-width'] as number;
          const routeCasing = layer('route-casing').paint['line-width'] as number;
          expect(overlay).toBeGreaterThan(routeCasing);
        });

        it('keeps the matched route opaque enough to follow', () => {
          expect(layer('overlay-line').paint['line-opacity']).toBe(1);
        });

        it('puts the overlay behind the activity line', () => {
          const ids = layersActivityMapLayerSpecs().map((l) => l.id);
          expect(ids.indexOf('overlay-line')).toBeLessThan(ids.indexOf('route-casing'));
        });

        it('reads the overlay from its own source', () => {
          expect(layer('overlay-line').source).toBe('overlay');
          const sources = buildActivitySources({
            routeGeoJSON: EMPTY_COLLECTION,
            overlayGeoJSON: EMPTY_COLLECTION,
            consolidatedPortionsGeoJSON: EMPTY_COLLECTION,
            sectionMarkersGeoJSON: EMPTY_COLLECTION,
            highlightGeoJSON: {
              type: 'Feature',
              properties: {},
              geometry: { type: 'Point', coordinates: [0, 0] },
            },
            endpointsGeoJSON: EMPTY_COLLECTION,
            sectionCreationLine: EMPTY_COLLECTION,
            sectionCreationMarkers: EMPTY_COLLECTION,
            userLocationGeoJSON: EMPTY_COLLECTION,
          });
          expect(Object.keys(sources)).toContain('overlay');
        });
      });

      describe('matched route overlay in fullscreen', () => {
        it('carries the matched route into fullscreen, where it was missing entirely', () => {
          const ids = buildFullscreenMatchedRouteLayers(true, palette).map((l) => l.id);
          expect(ids).toEqual(['fullscreen-overlay-line']);
        });

        it('draws the matched route behind the activity line, as the embedded map does', () => {
          const ids = fullscreenOrder();
          expect(ids.indexOf('fullscreen-overlay-line')).toBeLessThan(ids.indexOf('route-casing'));
          expect(ids.indexOf('route-casing')).toBeLessThan(ids.indexOf('route-line'));
        });

        it('draws the section portions and the PR icon above the activity line', () => {
          const ids = fullscreenOrder();
          expect(ids.indexOf('route-line')).toBeLessThan(ids.indexOf('fullscreen-portion-casing'));
          expect(ids.indexOf('route-line')).toBeLessThan(ids.indexOf('fullscreen-portion-line'));
          expect(ids.indexOf('fullscreen-portion-line')).toBeLessThan(
            ids.indexOf('fullscreen-pr-icon')
          );
        });

        it('keeps the matched route out of the layers drawn over the activity line', () => {
          const ids = buildFullscreenSectionLayers(true, palette).map((l) => l.id);
          expect(ids.some((id) => id.startsWith('fullscreen-overlay'))).toBe(false);
        });

        it('puts the layers a caller adds beneath the route first and the location dot last', () => {
          const ids = composeBaseMapLayers({
            palette,
            underRouteLayers: [{ id: 'under', type: 'line', source: 's', paint: {} }],
            overlayLayers: [{ id: 'over', type: 'line', source: 's', paint: {} }],
            userLocationLayers: [{ id: 'dot', type: 'circle', source: 's', paint: {} }],
          }).map((l) => l.id);
          expect(ids).toEqual(['under', 'route-casing', 'route-line', 'over', 'dot']);
        });

        it('hides the matched route when there is none to draw', () => {
          const hidden = buildFullscreenMatchedRouteLayers(false, palette).find(
            (l) => l.id === 'fullscreen-overlay-line'
          ) as { paint: Record<string, unknown> };
          expect(hidden.paint['line-opacity']).toBe(0);
        });

        it('gives fullscreen the same colour and weights as the embedded map', () => {
          const full = buildFullscreenMatchedRouteLayers(true, palette).find(
            (l) => l.id === 'fullscreen-overlay-line'
          ) as { paint: Record<string, unknown> };
          expect(full.paint['line-color']).toBe(palette.muted);
          expect(full.paint['line-width']).toBe(layer('overlay-line').paint['line-width']);
        });

        it('takes the matched route from its own source', () => {
          expect(
            Object.keys(buildFullscreenSectionSources(EMPTY_COLLECTION, EMPTY_COLLECTION))
          ).toContain('overlay');
        });
      });
    });

    /**
     * Scenario: the activity map's fullscreen view can be tilted over terrain, and
     * its section portions and matched route are drawn by layer builders that take
     * the same terrain flag as the inline map.
     *
     * Expected behaviour: on a tilted base the fullscreen lines are drawn at
     * `MAP_3D_SCALE` of their flat widths, as the inline map draws its own. On a
     * flat base they keep their flat widths.
     */

    describe('fullscreen section and matched-route lines over terrain', () => {
      it.each(['fullscreen-portion-casing', 'fullscreen-portion-line'])(
        'draws %s at the 3D width on a tilted base',
        (id) => {
          const flat = buildFullscreenSectionLayers(true, palette, false);
          const tilted = buildFullscreenSectionLayers(true, palette, true);

          expect(lineWidth(tilted, id)).toBeCloseTo(lineWidth(flat, id) * MAP_3D_SCALE);
        }
      );

      it('draws the section portions at their flat widths on a flat base', () => {
        const flat = buildFullscreenSectionLayers(true, palette);

        expect(lineWidth(flat, 'fullscreen-portion-casing')).toBe(6);
        expect(lineWidth(flat, 'fullscreen-portion-line')).toBe(4);
      });

      it('draws the matched route at the 3D width on a tilted base', () => {
        const flat = buildFullscreenMatchedRouteLayers(true, palette, false);
        const tilted = buildFullscreenMatchedRouteLayers(true, palette, true);

        expect(lineWidth(tilted, 'fullscreen-overlay-line')).toBeCloseTo(
          lineWidth(flat, 'fullscreen-overlay-line') * MAP_3D_SCALE
        );
      });
    });

    /**
     * Scenario: a section portion on an activity map, on the flat map.
     *
     * Expected behaviour: no boundary tick is drawn at a portion's start or end.
     * The ticks were built in degree space, so away from the equator they leaned
     * off the road and changed length with heading; the map design drops them, so
     * the flat map carries no layer or source for them.
     */

    describe('section boundary ticks', () => {
      it('adds no boundary layer to the flat map', () => {
        const ids = buildActivityLayers({
          palette,
          overlayHasData: true,
          gradientActive: false,
          gradientLineExpression: null,
          hasSectionOverlays: true,
          highlightedSectionId: null,
          hasHighlightPoint: false,
          creationMode: false,
          hasUserLocation: false,
        }).map((l) => l.id);

        expect(ids.filter((id) => id.includes('boundar'))).toEqual([]);
      });

      it('adds no boundary source to the flat map', () => {
        const input = {
          routeGeoJSON: EMPTY,
          overlayGeoJSON: EMPTY,
          consolidatedPortionsGeoJSON: EMPTY,
          sectionMarkersGeoJSON: EMPTY,
          highlightGeoJSON: {
            type: 'Feature',
            properties: {},
            geometry: { type: 'Point', coordinates: [0, 0] },
          },
          endpointsGeoJSON: EMPTY,
          sectionCreationLine: EMPTY,
          sectionCreationMarkers: EMPTY,
          userLocationGeoJSON: EMPTY,
        } as ActivitySourceInput;

        expect(
          Object.keys(buildActivitySources(input)).filter((k) => k.includes('boundar'))
        ).toEqual([]);
      });
    });
  });

  describe('trackEndpointShapes', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: a track's start and end markers differ only in hue, green against
     * red, which a red-green colour deficiency cannot tell apart.
     *
     * Expected behaviour: every map and thumbnail marks the start and the end with
     * different shapes, so the direction of travel reads without colour.
     */

    describe.each([
      ['activity', activityLayers],
      ['route', routeLayers],
      ['section', sectionLayers],
    ])('the %s map endpoints', (_name, build) => {
      const layers = build() as MapLayerSpec[];
      const endpointLayers = layers.filter((l) => l.source === 'endpoints');
      const glyph = endpointLayers.find((l) => l.type === 'symbol');

      it('draws a glyph over the endpoint dots that switches on position', () => {
        expect(glyph).toBeDefined();
        expect((glyph!.layout as Record<string, unknown>)['icon-image']).toEqual([
          'case',
          ['==', ['get', 'position'], 'start'],
          SECTION_START_ICON_ID,
          SECTION_END_ICON_ID,
        ]);
      });

      it('draws the glyph above the dots it labels', () => {
        const glyphIndex = layers.indexOf(glyph!);
        for (const dot of endpointLayers.filter((l) => l.type === 'circle')) {
          expect(layers.indexOf(dot)).toBeLessThan(glyphIndex);
        }
      });
    });

    describe('track thumbnail endpoints', () => {
      const points = [
        { x: 0, y: 0 },
        { x: 0.5, y: 0.2 },
        { x: 1, y: 1 },
      ];

      it('draws the end with a different shape from the start', async () => {
        const view = await render(<TrackPreview points={points} isDark={false} />);
        const [start, , finish] = fitTrackToBox(points, 48, 36, 4);
        const discsAt = (p: { x: number; y: number }) =>
          view.UNSAFE_getAllByType(Circle).filter((c) => c.props.cx === p.x && c.props.cy === p.y);
        const squaresAt = (p: { x: number; y: number }) =>
          view
            .UNSAFE_getAllByType(Rect)
            .filter(
              (r) => r.props.x + r.props.width / 2 === p.x && r.props.y + r.props.height / 2 === p.y
            );

        expect(discsAt(start).length).toBeGreaterThan(0);
        expect(squaresAt(start)).toHaveLength(0);
        expect(squaresAt(finish).length).toBeGreaterThan(0);
        expect(discsAt(finish)).toHaveLength(0);
      });

      it('draws nothing for a track too short to have two ends', async () => {
        const view = await render(<TrackPreview points={[{ x: 0, y: 0 }]} isDark />);
        expect(view.toJSON()).toBeNull();
      });
    });
  });

  describe('sectionColourKept', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: a section is drawn in the palette slot its id names in the list.
     * Expected behaviour: selecting it in the activity map keeps that slot, and the
     * section map draws its line dashed and the picked attempt's line solid in the
     * same slot, so neither turns black over the other.
     */

    describe('a section keeps its colour', () => {
      it.each(['light', 'dark'] as const)('in the activity map when selected (%s)', (base) => {
        const palette = mapPalette(base);
        const layers = buildActivityLayers({
          palette,
          highlightedSectionId: 's1',
          hasSectionOverlays: true,
        } as never);
        const colour = JSON.stringify(paint(layers, SECTION_LINE_HIT_LAYER_ID)['line-color']);
        expect(colour).toContain('colorIndex');
        expect(colour).toContain(palette.layer.sections[0]);
      });

      it.each(['light', 'dark'] as const)('in the section map (%s)', (base) => {
        const palette = mapPalette(base);
        const slot = palette.layer.sections[2]!;
        const layers = buildSectionLayers({
          palette,
          sectionColour: slot,
          shadowGeoJSON: empty,
          extensionGeoJSON: empty,
          sectionGeoJSON: empty,
          trimmedGeoJSON: empty,
          allTracesFeatureCollection: empty,
          highlightedLapGeoJSON: empty,
          highlightedTraceGeoJSON: empty,
          hasAllTraces: false,
          endpoints: empty,
          sectionContext: false,
          trimRange: null,
          hasExtension: false,
          showExtensionAndSection: true,
          trimCasingWidth: 5,
          trimLineWidth: 4,
          traceCasingWidth: 5,
          traceLineWidth: 4,
        } as never);
        expect(paint(layers, 'section-line')['line-color']).toBe(slot);
        expect(paint(layers, 'section-line')['line-dasharray']).toBeDefined();
        expect(paint(layers, 'highlighted-trace-line')['line-color']).toBe(slot);
        expect(paint(layers, 'highlighted-lap-line')['line-color']).toBe(slot);
      });
    });
  });

  describe('inlineMapLocationDot', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: the locate button on the inline activity and section maps shows the
     * athlete's position, as the regional map does.
     *
     * Expected behaviour: each spec set always declares the dot source, empty with no
     * fix, and draws the dot above the map's own layers; fullscreen section specs
     * leave the dot to the fullscreen shell, which draws its own.
     */

    describe('activity map location dot', () => {
      it('declares the dot source with no fix, as the empty collection', () => {
        const source = activitySourcesActivityMapLayerSpecs(null)[USER_LOCATION_SOURCE_ID] as {
          data: GeoJSON.FeatureCollection;
        };
        expect(source.data.features).toHaveLength(0);
      });

      it('puts the fix in the dot source', () => {
        const source = activitySourcesActivityMapLayerSpecs(FIX)[USER_LOCATION_SOURCE_ID] as {
          data: GeoJSON.FeatureCollection;
        };
        expect(source.data.features[0]?.geometry).toEqual({ type: 'Point', coordinates: FIX });
      });

      it('draws the dot last, hidden with no fix and shown with one', () => {
        const hidden = activityLayersInlineMapLocationDot(false);
        expect(hidden.slice(-2).map((l) => l.id)).toEqual([
          'user-location-outer',
          'user-location-inner',
        ]);
        expect(dotOpacities(hidden)).toEqual([0, 0]);
        expect(dotOpacities(activityLayersInlineMapLocationDot(true))).toEqual([0.3, 1]);
      });
    });

    describe('section map location dot', () => {
      it('declares the dot source with no fix and draws the dot last', () => {
        const input = {
          ...sectionInput,
          userLocationGeoJSON: buildUserLocationCollection(null),
          hasUserLocation: false,
        };
        const source = buildSectionSources(input)[USER_LOCATION_SOURCE_ID] as {
          data: GeoJSON.FeatureCollection;
        };
        expect(source.data.features).toHaveLength(0);
        const layers = buildSectionLayers({ ...input, palette: mapPalette('light') });
        expect(layers.slice(-2).map((l) => l.id)).toEqual([
          'user-location-outer',
          'user-location-inner',
        ]);
        expect(dotOpacities(layers)).toEqual([0, 0]);
      });

      it('shows the dot once a fix is held', () => {
        const input = {
          ...sectionInput,
          userLocationGeoJSON: buildUserLocationCollection(FIX),
          hasUserLocation: true,
        };
        const source = buildSectionSources(input)[USER_LOCATION_SOURCE_ID] as {
          data: GeoJSON.FeatureCollection;
        };
        expect(source.data.features).toHaveLength(1);
        expect(
          dotOpacities(buildSectionLayers({ ...input, palette: mapPalette('light') }))
        ).toEqual([0.3, 1]);
      });

      it('adds no dot when the caller passes none, so the fullscreen shell keeps its own', () => {
        expect(buildSectionSources(sectionInput)[USER_LOCATION_SOURCE_ID]).toBeUndefined();
        expect(
          dotOpacities(buildSectionLayers({ ...sectionInput, palette: mapPalette('light') }))
        ).toEqual([]);
      });
    });
  });

  describe('mapLineRoles', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Expected behaviour: a detail map draws its subject in the base's route colour
     * whatever the sport, on the base's casing. Context (the matched route, other
     * attempts, the parts outside a highlighted section) is the base's muted colour
     * rather than a fainter subject. Selection marks (the highlighted attempt, the
     * scrub cursor, the finish square) are the base's ink. The start is the base's
     * start colour, a record is the base's record colour, and a section badge is a
     * disc in its section's hue carrying its number in that slot's ink.
     */

    describe.each(BASES)('on the %s base', (base) => {
      const palette = mapPalette(base);

      it('marks the start in the start colour and the finish in ink, on the casing', () => {
        const layers = buildEndpointLayers(palette);
        expect(paintMapLineRoles(layers, 'endpoint-border')['circle-color']).toBe(palette.casing);
        const fill = paintMapLineRoles(layers, 'endpoint-fill')['circle-color'] as unknown[];
        expect(fill[2]).toBe(palette.start);
        expect(fill[3]).toBe(palette.ink);
        expect(paintMapLineRoles(layers, 'endpoint-icon')['icon-color']).toBe(palette.casing);
      });

      it('draws the scrub cursor as an ink dot ringed in the casing', () => {
        const layers = activity(palette, null);
        expect(paintMapLineRoles(layers, 'highlight-fill')['circle-color']).toBe(palette.ink);
        expect(paintMapLineRoles(layers, 'highlight-border')['circle-color']).toBe(palette.casing);
      });

      it('draws the activity line in the route colour on the casing', () => {
        const layers = activity(palette, null);
        expect(paintMapLineRoles(layers, 'route-casing')['line-color']).toBe(palette.casing);
        expect(paintMapLineRoles(layers, 'route-line')['line-color']).toBe(palette.route);
        expect(paintMapLineRoles(layers, 'route-line')['line-opacity']).toBe(1);
      });

      it('mutes the activity line by colour, not opacity, while a section is highlighted', () => {
        const layers = activity(palette, 's1');
        expect(paintMapLineRoles(layers, 'route-line')['line-color']).toBe(palette.muted);
        expect(paintMapLineRoles(layers, 'route-line')['line-opacity']).toBe(1);
        // The highlighted section keeps its own hue rather than turning to ink, so it still reads
        // as the slot the list names; only the others are muted.
        const portion = paintMapLineRoles(layers, 'portion-line')['line-color'] as unknown[];
        expect(JSON.stringify(portion[2])).toContain('colorIndex');
        expect(JSON.stringify(portion[2])).toContain(palette.layer.sections[0]);
        expect(portion[3]).toBe(palette.muted);
      });

      it('draws section portions in the section hue, a record included, on the base edge', () => {
        const hue = colourIndexExpression(palette.layer.sections, ['get', 'colorIndex']);
        const layers = activity(palette, null);
        expect(paintMapLineRoles(layers, 'portion-line')['line-color']).toEqual(hue);
        expect(paintMapLineRoles(layers, 'portion-casing')['line-color']).toBe(palette.edge);
        const fullscreen = buildFullscreenSectionLayers(true, palette);
        expect(paintMapLineRoles(fullscreen, 'fullscreen-portion-line')['line-color']).toEqual(hue);
        expect(paintMapLineRoles(fullscreen, 'fullscreen-portion-casing')['line-color']).toBe(
          palette.edge
        );
      });

      it('draws section badges in the section hue on the base edge, with the slot ink, and the trophy in record', () => {
        const layers = activity(palette, null);
        const hue = colourIndexExpression(palette.layer.sections, ['get', 'colorIndex']);
        const ink = colourIndexExpression(
          palette.layer.sections.map((_, slot) => sectionNumberInk(slot)),
          ['get', 'colorIndex']
        );
        expect(palette.layer.sectionInk).toEqual(
          palette.layer.sections.map((_, i) => sectionNumberInk(i))
        );
        expect(paintMapLineRoles(layers, 'section-marker-circle')['circle-color']).toEqual(hue);
        expect(paintMapLineRoles(layers, 'section-marker-circle')['circle-stroke-color']).toBe(
          palette.edge
        );
        expect(paintMapLineRoles(layers, 'section-marker-border')['circle-color']).toBe(
          palette.edge
        );
        expect(paintMapLineRoles(layers, 'section-marker-label')['text-color']).toEqual(ink);
        expect(paintMapLineRoles(layers, 'section-marker-pr-icon')['icon-color']).toBe(
          palette.record
        );
      });

      it('draws the matched route as muted context with no casing', () => {
        for (const layers of [
          activity(palette, null),
          buildFullscreenMatchedRouteLayers(true, palette),
        ]) {
          const line = layers.find((l) => l.id.endsWith('overlay-line'));
          expect(line?.paint?.['line-color']).toBe(palette.muted);
          expect(line?.paint?.['line-width']).toBe(8);
          expect(layers.some((l) => l.id.endsWith('overlay-casing'))).toBe(false);
        }
      });

      it('draws section creation in ink with start and finish markers', () => {
        const marker = sectionCreationMarkerPaint('position', palette)['circle-color'];
        expect(marker[2]).toBe(palette.start);
        expect(marker[3]).toBe(palette.ink);
        expect(sectionCreationLinePaint(palette)['line-color']).toBe(palette.ink);
      });

      it('draws the section line in route, context in muted and attempts in ink', () => {
        const layers = section(palette);
        expect(paintMapLineRoles(layers, 'section-line')['line-color']).toBe(palette.route);
        expect(paintMapLineRoles(layers, 'section-casing')['line-color']).toBe(palette.casing);
        expect(paintMapLineRoles(layers, 'trimmed-line')['line-color']).toBe(palette.route);
        expect(paintMapLineRoles(layers, 'extension-line')['line-color']).toBe(palette.muted);
        expect(paintMapLineRoles(layers, 'shadow-line')['line-color']).toBe(palette.muted);
        for (const id of ['all-traces', 'highlighted-lap', 'highlighted-trace']) {
          expect(paintMapLineRoles(layers, `${id}-line`)['line-color']).toBe(palette.ink);
          expect(paintMapLineRoles(layers, `${id}-casing`)['line-color']).toBe(palette.casing);
        }
      });

      it('draws the route line in route, other attempts in muted and the pick in ink', () => {
        const build = (routeContext: boolean) =>
          buildRouteLayers({ palette, routeContext, fadedFilter: undefined, includeRoute: true });
        const layers = build(false);
        expect(paintMapLineRoles(layers, 'route-line')['line-color']).toBe(palette.route);
        expect(paintMapLineRoles(layers, 'faded-traces-line')['line-color']).toBe(palette.muted);
        expect(paintMapLineRoles(layers, 'faded-traces-line')['line-opacity']).toBeUndefined();
        expect(paintMapLineRoles(layers, 'highlighted-line')['line-color']).toBe(palette.ink);
        expect(paintMapLineRoles(layers, 'highlighted-casing')['line-color']).toBe(palette.casing);
        const picked = build(true);
        expect(paintMapLineRoles(picked, 'route-line')['line-color']).toBe(palette.muted);
        expect(paintMapLineRoles(picked, 'route-line')['line-opacity']).toBeUndefined();
      });

      it('mutes the section line by colour while an attempt is shown', () => {
        const layers = section(palette, true);
        expect(paintMapLineRoles(layers, 'section-line')['line-color']).toBe(palette.muted);
        expect(paintMapLineRoles(layers, 'section-line')['line-opacity']).toBeUndefined();
        expect(paintMapLineRoles(layers, 'section-casing')['line-opacity']).toBe(0);
      });

      it('draws the fullscreen subject in route, or muted when it is context', () => {
        const input = { palette, underRouteLayers: [], overlayLayers: [], userLocationLayers: [] };
        expect(paintMapLineRoles(composeBaseMapLayers(input), 'route-line')['line-color']).toBe(
          palette.route
        );
        expect(
          paintMapLineRoles(composeBaseMapLayers({ ...input, routeContext: true }), 'route-line')[
            'line-color'
          ]
        ).toBe(palette.muted);
      });

      it('draws the fullscreen subject in the ramp the inline map draws, when it is banded', () => {
        const ramp = ['step', ['line-progress'], palette.div['warm-1'], 0.5, palette.div.mid];
        const input = { palette, underRouteLayers: [], overlayLayers: [], userLocationLayers: [] };
        const banded = paintMapLineRoles(
          composeBaseMapLayers({ ...input, routeGradient: ramp }),
          'route-line'
        );
        expect(banded['line-gradient']).toEqual(ramp);
        expect(banded['line-color']).toBeUndefined();
      });

      it('draws the location dot in the location colour', () => {
        const layers = buildUserLocationLayers(true, palette);
        expect(paintMapLineRoles(layers, 'user-location-inner')['circle-color']).toBe(
          palette.location
        );
        expect(paintMapLineRoles(layers, 'user-location-outer')['circle-color']).toBe(
          palette.location
        );
      });

      it('draws a cluster as a route disc in badge ink, and edges the sport-coloured pick', () => {
        const layers = buildRegionalLayers({
          palette,
          showActivities: true,
          showSections: true,
          showRoutes: true,
          showHeatmap: false,
          heatmapEnabled: false,
          hasSpider: true,
          hasUserLocation: true,
          hasRouteData: true,
          selectedActivityId: 'a',
          selectedSectionId: null,
          selectedRouteId: null,
          routeColor: '#abcdef',
        });
        expect(paintMapLineRoles(layers, 'cluster-circles')['circle-color']).toBe(palette.route);
        expect(paintMapLineRoles(layers, 'cluster-count')['text-color']).toBe(palette.badgeInk);
        expect(paintMapLineRoles(layers, 'selected-route-outline')['line-color']).toBe(
          palette.edge
        );
      });
    });
  });

  describe('mapPayloadSize', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: every map is a WebView, so a page is one string handed across the
     * bridge and every later change is a script injected into it. Those strings
     * are held on the JS heap and parsed by the page, and nothing about their size
     * shows up in a test that only checks what they contain.
     *
     * Expected behaviour: each page and each injection stays within a ceiling set
     * at its measured length plus headroom, and a mount sends each piece of data
     * once. Fixtures are fixed, so every number is a length or a count and no
     * clock is read.
     */

    /** A three-hour ride at one point a second. */

    /** A feed card's preview track. */

    /** Characters of data a mount has to carry: each distinct data object once. */

    /**
     * What a first render costs: the injected script, and every character
     * `JSON.stringify` produced on the way to it, the patcher's comparisons
     * included.
     */

    describe('map page size', () => {
      // Every page inlines the whole MapLibre GL bundle and stylesheet in its head,
      // which is most of each number. Measured: map surface 1,159,689, snapshot
      // worker 1,104,248.
      const PAGE_CEILING = 1_400_000;

      it('keeps the map surface page within its ceiling', () => {
        const html = buildMapSurfaceHtml({
          style: 'light',
          camera: { center: [6.6, 46.5], zoom: 12 },
          interaction: { scroll: true, zoom: true, rotate: true, pitch: true },
          devicePixelRatio: 2,
          reduceMotion: false,
          regionChangeThrottleMs: 100,
        });
        expect(html.length).toBeLessThanOrEqual(PAGE_CEILING);
      });

      it('keeps the snapshot worker page within its ceiling', () => {
        expect(buildSnapshotWorkerHtml(0).length).toBeLessThanOrEqual(PAGE_CEILING);
      });
    });

    describe('map mount size', () => {
      it('sends a three-hour ride once on the activity map, with or without the gradient', () => {
        const route = lineCollection(track(RIDE_POINTS));
        const routeLength = JSON.stringify(route).length;

        for (const gradientActive of [false, true]) {
          const { sources, layers } = activitySpecs(route, gradientActive);
          const { script, stringified } = mountActivityMapLayerSpecs(sources, layers);

          expect(distinctDataLength(sources)).toBeLessThan(1.01 * routeLength);
          expect(script).toBeLessThanOrEqual(1.1 * routeLength + layerLength(layers));
          // The patcher keeps each source's serialisation to compare the next
          // render against, and the script serialises the patch again.
          expect(stringified).toBeLessThanOrEqual(2.2 * routeLength + 2 * layerLength(layers));
        }
      });

      it('sends the regional markers and route lines once', () => {
        const { sources, layers } = regionalSpecs();
        const data = distinctDataLength(sources);
        const { script, stringified } = mountActivityMapLayerSpecs(sources, layers);

        expect(script).toBeLessThanOrEqual(1.1 * data + layerLength(layers));
        expect(stringified).toBeLessThanOrEqual(2.2 * data + 2 * layerLength(layers));
      });
    });

    describe('snapshot request size', () => {
      it('keeps one preview render request within its ceiling', () => {
        const coordinates = track(PREVIEW_POINTS);
        const script = buildRenderSnapshotScript(
          {
            activityId: 'ride-1',
            coordinates,
            camera: { center: coordinates[50], zoom: 12, bearing: 30, pitch: 58 },
            mapStyle: 'light',
          },
          0,
          1
        );
        // Measured 67,904: the request carries the whole inline basemap style
        // and the render code with it.
        expect(script.length).toBeLessThanOrEqual(81_000);
      });
    });
  });
});
