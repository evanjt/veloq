/**
 * Source and layer specs for the inline route map.
 */
import type { MapPalette } from '@/theme';
import {
  boundsOfLngLat,
  buildDeltaGapLayer,
  buildEndpointLayers,
  DELTA_GAPS_SOURCE_ID,
  ENDPOINT_AND_DIRECTION_IMAGES,
  buildDirectionLayer,
  type LineDirection,
  lineBandExpression,
  MAP_3D_SCALE,
  USER_LOCATION_SOURCE_ID,
  buildUserLocationLayers,
  type LineBand,
  type LngLat,
  type MapLayerSpec,
  type MapSourceSpec,
  type MapSubjectSpecs,
} from '@/features/maps';
import { SUBJECT_CASING_WIDTH, SUBJECT_LINE_WIDTH } from '@/features/maps/lib/mapLineWidths';
import { EFFORT_HIT_LAYER_ID } from '../lib/effortAtTap';
import { buildScrubLayers, SCRUB_SOURCE_ID, scrubMarkerCollection } from '../lib/scrubMarker';

/** Room around the route's own line for traces that stray outside it, as a fraction of its span. */
const ROUTE_MAP_BOUNDS_SPAN_SHARE = 0.1;

interface RouteMapSpecInput {
  /** The route's representative line, as points and as the collection drawn. */
  routeCoords: readonly LngLat[];
  routeLine: GeoJSON.FeatureCollection;
  /** Every attempt's trace, each carrying its activity id. */
  fadedTraces: GeoJSON.FeatureCollection;
  /** The picked attempt or lap, drawn over the rest. */
  highlightedTrace: GeoJSON.FeatureCollection;
  endpoints: GeoJSON.FeatureCollection;
  /** The stretches of the route line the shown attempt has no data for. */
  deltaGaps: GeoJSON.FeatureCollection;
  palette: MapPalette;
  /** Hides the highlighted attempt from the faded layer. */
  fadedFilter: unknown[] | undefined;
  /** An attempt is picked, so the route itself is context. */
  routeContext: boolean;
  deltaBands: readonly LineBand[] | null;
  /** The marker for the distance the delta chart is scrubbed to. Empty when none is. */
  scrubGeoJSON?: GeoJSON.FeatureCollection;
  /** The map is tilted over terrain, where lines are drawn at `MAP_3D_SCALE`. */
  terrain?: boolean;
  /** A tap on an effort's trace is read, so that layer is hit-tested. */
  effortsTappable?: boolean;
  /** The direction the chart is on, drawn as chevrons along the route line. */
  shownDirection?: LineDirection | null;
  /** The athlete's location, drawn as a dot once the locate button has found it. */
  userLocationGeoJSON?: GeoJSON.FeatureCollection;
  hasUserLocation?: boolean;
}

/** Everything a route's map draws, and the extent it fits. */
export function routeMapSpecs(input: RouteMapSpecInput): MapSubjectSpecs {
  return {
    sources: buildRouteSources(
      {
        'faded-traces': { kind: 'geojson', data: input.fadedTraces },
        'highlighted-trace': { kind: 'geojson', data: input.highlightedTrace },
        endpoints: { kind: 'geojson', data: input.endpoints },
        [DELTA_GAPS_SOURCE_ID]: { kind: 'geojson', data: input.deltaGaps },
        [SCRUB_SOURCE_ID]: {
          kind: 'geojson',
          data: input.scrubGeoJSON ?? scrubMarkerCollection(null),
        },
        ...(input.userLocationGeoJSON
          ? {
              [USER_LOCATION_SOURCE_ID]: {
                kind: 'geojson' as const,
                data: input.userLocationGeoJSON,
              },
            }
          : {}),
      },
      input.routeLine
    ),
    layers: [
      ...buildRouteLayers({
        palette: input.palette,
        routeContext: input.routeContext,
        fadedFilter: input.fadedFilter,
        includeRoute: true,
        deltaBands: input.deltaBands,
        terrain: input.terrain ?? false,
        shownDirection: input.shownDirection ?? null,
      }),
      ...(input.userLocationGeoJSON
        ? buildUserLocationLayers(
            !!input.hasUserLocation,
            input.palette,
            input.terrain ? MAP_3D_SCALE : 1
          )
        : []),
    ],
    images: ENDPOINT_AND_DIRECTION_IMAGES,
    interactiveLayers: input.effortsTappable ? [EFFORT_HIT_LAYER_ID] : undefined,
    bounds: boundsOfLngLat(input.routeCoords, ROUTE_MAP_BOUNDS_SPAN_SHARE),
  };
}

/**
 * The inline map's sources: the overlays and the route itself. line-gradient
 * addresses the route by line-progress, which needs line metrics.
 */
export function buildRouteSources(
  overlaySources: Record<string, MapSourceSpec>,
  routeLine: GeoJSON.FeatureCollection
): Record<string, MapSourceSpec> {
  return { ...overlaySources, route: { kind: 'geojson', data: routeLine, lineMetrics: true } };
}

/**
 * Layer stack, back to front: other attempts in the muted colour, then the route, then
 * whatever the caller singled out, then the endpoint dots.
 */
export function buildRouteLayers({
  palette,
  routeContext,
  fadedFilter,
  includeRoute,
  deltaBands = null,
  terrain = false,
  shownDirection = null,
}: {
  /** The colours of the base map drawn under the layers. */
  palette: MapPalette;
  /** An attempt is picked, so the route itself is context and takes the muted colour. */
  routeContext: boolean;
  /** Hides the highlighted attempt from the faded layer. */
  fadedFilter: unknown[] | undefined;
  /** Off in fullscreen, where the shell draws the route itself. */
  includeRoute: boolean;
  /**
   * The bands of the route line by how far ahead or behind the shown attempt
   * is, while the chart shows the delta plot. Without them the line is the
   * base's route colour.
   */
  deltaBands?: readonly LineBand[] | null;
  /** The map is tilted over terrain, so every line is drawn at `MAP_3D_SCALE`. */
  terrain?: boolean;
  /** The direction the chart is on, drawn over the route line. Null draws nothing. */
  shownDirection?: LineDirection | null;
}): MapLayerSpec[] {
  const scale = terrain ? MAP_3D_SCALE : 1;
  const routeLayers: MapLayerSpec[] = includeRoute
    ? [
        {
          id: 'route-casing',
          type: 'line',
          source: 'route',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': palette.casing,
            // Context lines carry no casing.
            'line-opacity': routeContext ? 0 : 1,
            'line-width': SUBJECT_CASING_WIDTH * scale,
          },
        },
        {
          id: 'route-line',
          type: 'line',
          source: 'route',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            ...(deltaBands
              ? { 'line-gradient': lineBandExpression(deltaBands, palette) }
              : { 'line-color': routeContext ? palette.muted : palette.route }),
            'line-width': SUBJECT_LINE_WIDTH * scale,
          },
        },
      ]
    : [];

  return [
    {
      id: 'faded-traces-line',
      type: 'line',
      source: 'faded-traces',
      filter: fadedFilter,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': palette.muted,
        'line-width': 2 * scale,
      },
    },
    ...routeLayers,
    buildDeltaGapLayer(palette, SUBJECT_LINE_WIDTH * scale),
    ...(includeRoute
      ? [
          buildDirectionLayer({
            id: 'route-direction',
            source: 'route',
            palette,
            direction: shownDirection,
          }),
        ]
      : []),
    {
      id: 'highlighted-casing',
      type: 'line',
      source: 'highlighted-trace',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': palette.casing, 'line-width': SUBJECT_CASING_WIDTH * scale },
    },
    {
      id: 'highlighted-line',
      type: 'line',
      source: 'highlighted-trace',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': palette.ink, 'line-width': SUBJECT_LINE_WIDTH * scale },
    },
    ...buildEndpointLayers(palette, { scale }),
    ...buildScrubLayers(palette, scale),
  ];
}
