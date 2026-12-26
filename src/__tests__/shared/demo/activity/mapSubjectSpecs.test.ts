/**
 * Each detail map kind builds what it draws with one function of its data, which the kind's view
 * and a host's shared surface both use. These pin that each returns its subject's line, the layers
 * over it, the icons those layers name and the extent the map fits.
 */
import { mapPalette } from '@/theme';
import { EMPTY_FEATURE_COLLECTION, lngLatFromShort } from '@/features/maps';
import {
  activityMapImages,
  activityMapSpecs,
  SECTION_MARKER_LAYER_IDS,
  type ActivityLayerInput,
  type ActivitySourceInput,
} from '@/features/maps/lib/activityMapLayerSpecs';
import { routeMapSpecs } from '@/features/routes/components/routeMapLayerSpecs';
import { SECTION_EFFORT_HIT_LAYER_ID } from '@/features/routes/lib/effortAtTap';
import { sectionMapSpecs } from '@/features/routes/components/sectionMapLayerSpecs';

const palette = mapPalette('light');

const lineCollection = (coords: [number, number][]): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } },
  ],
});

const meadow = lngLatFromShort([
  { lat: 45, lng: 6 },
  { lat: 45.01, lng: 6.02 },
  { lat: 45.02, lng: 6.04 },
]);

describe('routeMapSpecs', () => {
  const input = {
    routeCoords: meadow,
    routeLine: lineCollection(meadow),
    fadedTraces: EMPTY_FEATURE_COLLECTION,
    highlightedTrace: EMPTY_FEATURE_COLLECTION,
    endpoints: EMPTY_FEATURE_COLLECTION,
    deltaGaps: EMPTY_FEATURE_COLLECTION,
    palette,
    fadedFilter: undefined,
    routeContext: false,
    deltaBands: null,
  };

  it('has no extent for a route with no line', () => {
    expect(routeMapSpecs({ ...input, routeCoords: [] }).bounds).toBeNull();
  });
});

describe('sectionMapSpecs', () => {
  const sectionLine = lineCollection(meadow);
  const base = {
    sectionGeoJSON: sectionLine,
    trimmedGeoJSON: EMPTY_FEATURE_COLLECTION,
    shadowGeoJSON: EMPTY_FEATURE_COLLECTION,
    afterGeoJSON: EMPTY_FEATURE_COLLECTION,
    extensionGeoJSON: EMPTY_FEATURE_COLLECTION,
    allTracesFeatureCollection: EMPTY_FEATURE_COLLECTION,
    hasAllTraces: false,
    highlightedTraceFilter: undefined,
    highlightedTraceGeoJSON: EMPTY_FEATURE_COLLECTION,
    highlightedLapGeoJSON: EMPTY_FEATURE_COLLECTION,
    endpoints: EMPTY_FEATURE_COLLECTION,
    deltaGapsGeoJSON: EMPTY_FEATURE_COLLECTION,
    sectionContext: false,
    trimRange: null,
    hasExtension: false,
    showExtensionAndSection: true,
    trimCasingWidth: 5,
    trimLineWidth: 4,
    traceCasingWidth: 5,
    traceLineWidth: 4,
    palette,
    extentCoords: meadow,
  };

  it('hit-tests every effort trace only when taps on efforts are read', () => {
    const traces = lineCollection(meadow);
    const off = sectionMapSpecs({
      ...base,
      allTracesFeatureCollection: traces,
      hasAllTraces: true,
    });
    expect(off.interactiveLayers).toBeUndefined();
    const on = sectionMapSpecs({
      ...base,
      allTracesFeatureCollection: traces,
      hasAllTraces: true,
      effortsTappable: true,
    });
    expect(on.interactiveLayers).toEqual([SECTION_EFFORT_HIT_LAYER_ID]);
    const hitLayer = on.layers.find((layer) => layer.id === SECTION_EFFORT_HIT_LAYER_ID);
    expect(hitLayer).toMatchObject({ type: 'line', source: 'all-traces' });
    expect(hitLayer).not.toHaveProperty('filter');
  });
});

describe('activityMapSpecs', () => {
  const track = lineCollection(meadow);
  const coordinates = [
    { latitude: 45, longitude: 6 },
    { latitude: 45.02, longitude: 6.04 },
  ];
  const sources = (highlight: [number, number]): ActivitySourceInput => ({
    routeGeoJSON: track,
    overlayGeoJSON: EMPTY_FEATURE_COLLECTION,
    consolidatedPortionsGeoJSON: EMPTY_FEATURE_COLLECTION,
    sectionMarkersGeoJSON: EMPTY_FEATURE_COLLECTION,
    highlightGeoJSON: {
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: highlight },
    },
    endpointsGeoJSON: EMPTY_FEATURE_COLLECTION,
    sectionCreationLine: EMPTY_FEATURE_COLLECTION,
    sectionCreationMarkers: EMPTY_FEATURE_COLLECTION,
    userLocationGeoJSON: EMPTY_FEATURE_COLLECTION,
  });
  const layers: ActivityLayerInput = {
    palette,
    overlayHasData: false,
    gradientActive: false,
    gradientLineExpression: null,
    hasSectionOverlays: false,
    highlightedSectionId: null,
    hasHighlightPoint: true,
    creationMode: false,
    hasUserLocation: false,
  };

  it('draws the track, takes taps on the section markers and fits the track', () => {
    const specs = activityMapSpecs({ sources: sources([6, 45]), layers, coordinates });

    expect(specs.sources.route).toEqual({ kind: 'geojson', data: track, lineMetrics: true });
    expect(specs.layers.some((layer) => layer.source === 'route')).toBe(true);
    expect(specs.images).toBe(activityMapImages(palette.isDark));
    expect(specs.interactiveLayers).toEqual([
      ...SECTION_MARKER_LAYER_IDS,
      'portion-line',
      'overlay-line',
    ]);
    expect(specs.bounds).toEqual({ sw: [6, 45], ne: [6.04, 45.02] });
  });

  it('has no extent for an activity with no track', () => {
    expect(
      activityMapSpecs({ sources: sources([6, 45]), layers, coordinates: [] }).bounds
    ).toBeNull();
  });
});
