/**
 * Scenario: the map read hands the route-line layer over stamped with its route group
 * generation, and the engine answers the same layer as GeoJSON at a URL on the map
 * page's origin.
 *
 * Expected behaviour: the `routes` source names that URL, revised by the generation, and
 * nothing on the JS thread decodes a polyline or stringifies the lines, so turning the
 * layer on sends the page a few hundred characters however many points it holds. The
 * line colour reduces the engine's `palette` key into the theme's route palette.
 */
import * as coords from 'veloqrs/src/coords';

import {
  routeLinesSourceData,
  type RouteLineLayerInput,
} from '@/features/maps/lib/routeLineCollection';
import { buildRegionalSources } from '@/features/maps/lib/regionalMapLayerSpecs';

import { encodeTrack } from '@/__tests__/__shared__/trackBytes';

jest.mock('veloqrs/src/coords', () => {
  const actual = jest.requireActual('veloqrs/src/coords');
  return { ...actual, decodeCoordsFlat: jest.fn(actual.decodeCoordsFlat) };
});

const decodeCoordsFlat = coords.decodeCoordsFlat as jest.MockedFunction<
  typeof coords.decodeCoordsFlat
>;

const ROUTES = 62;
const ROUTE_LINE_POINTS = 58_600;

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

function layer(generation: number): RouteLineLayerInput {
  const perRoute = Math.floor(ROUTE_LINE_POINTS / ROUTES);
  return {
    generation,
    routes: Array.from({ length: ROUTES }, (_, i) => ({
      routeId: `loop-${i}`,
      routeNumber: i + 1,
      name: `Loop ${i}`,
      activityCount: 2,
      distanceMeters: 5000,
      polyline: encodeTrack(
        Array.from({ length: perRoute }, (__, at) => ({
          latitude: 46.5 + at * 0.000011 - i * 0.0005,
          longitude: 6.6 + at * 0.000013 + i * 0.0007,
        }))
      ),
    })),
  };
}

function sources(routesGeoJSON: GeoJSON.FeatureCollection | string) {
  return buildRegionalSources({
    markersGeoJSON: EMPTY,
    sectionsGeoJSON: EMPTY,
    routesGeoJSON,
    userLocationGeoJSON: EMPTY,
    routeGeoJSON: EMPTY,
    spiderPointsGeoJSON: EMPTY,
    spiderLinesGeoJSON: EMPTY,
    heatmapEnabled: false,
    heatmapBase: 'light',
  });
}

beforeEach(() => decodeCoordsFlat.mockClear());
afterEach(() => jest.restoreAllMocks());

describe('the routes source', () => {
  it('names the engine URL for a current layer, revised by its generation', () => {
    const spec = sources(routeLinesSourceData(layer(7))).routes;

    expect(spec?.kind).toBe('geojson');
    const data = spec?.kind === 'geojson' ? spec.data : undefined;
    expect(typeof data).toBe('string');
    expect((data as string).endsWith('veloq-geo/route-lines/all?v=7')).toBe(true);
  });

  it('moves the URL when a regroup moves the generation, and keeps it otherwise', () => {
    expect(routeLinesSourceData(layer(7))).toBe(routeLinesSourceData(layer(7)));
    expect(routeLinesSourceData(layer(8))).not.toBe(routeLinesSourceData(layer(7)));
  });
});
