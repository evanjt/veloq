/**
 * Source and layer specs for the section detail map.
 *
 * One definition drives both the inline surface and the fullscreen shell, so
 * the two views cannot drift apart. Every source stays declared even when it is
 * empty, which keeps a toggle to a data swap rather than a layer rebuild.
 */
import { subjectLineLayers } from '@/features/maps/light';
import type { MapPalette } from '@/theme';
import {
  boundsOfLngLat,
  DELTA_GAPS_SOURCE_ID,
  ENDPOINT_AND_DIRECTION_IMAGES,
  type LngLat,
  type MapSubjectSpecs,
  buildDeltaGapLayer,
  lineBandExpression,
  type LineBand,
  type LineDirection,
  type MapLayerSpec,
  type MapSourceSpec,
  USER_LOCATION_SOURCE_ID,
  buildDirectionLayer,
  buildEndpointLayers,
  buildUserLocationLayers,
  MAP_3D_SCALE,
  SECTION_LINE_DASH,
} from '@/features/maps';
import type { SectionMapLayers } from './useSectionMapLayers';
import { SECTION_MAP_BOUNDS_SPAN_SHARE } from '../lib/sectionMapCamera';
import { SECTION_EFFORT_HIT_LAYER_ID } from '../lib/effortAtTap';
import { buildScrubLayers, SCRUB_SOURCE_ID, scrubMarkerCollection } from '../lib/scrubMarker';

interface SectionLayerInput extends SectionMapLayers {
  endpoints: GeoJSON.FeatureCollection;
  /** An attempt, a lap or a trim is shown, so the section itself is context. */
  sectionContext: boolean;
  trimRange: { start: number; end: number } | null;
  hasExtension: boolean;
  /** Fullscreen drops the context overlays and draws the trim a touch heavier. */
  showExtensionAndSection: boolean;
  trimCasingWidth: number;
  trimLineWidth: number;
  traceCasingWidth: number;
  traceLineWidth: number;
  /**
   * The bands of the section line by how far ahead or behind the shown attempt
   * is, while the chart shows the delta plot. Without them the line is the
   * base's route colour.
   */
  deltaBands?: readonly LineBand[] | null;
  /** A tap on an effort's trace is read, so every trace is hit-tested, drawn or not. */
  effortsTappable?: boolean;
  /** The stretches of the section line the shown attempt has no data for, cut as geometry. */
  deltaGapsGeoJSON: GeoJSON.FeatureCollection;
  /**
   * The direction the performance panel is on, drawn as chevrons along the
   * section line. Null where the section is ridden one way only.
   */
  shownDirection?: LineDirection | null;
  /**
   * The athlete's position, drawn as a dot above the section. Left out where a
   * shell draws its own dot, so the same source id is never declared twice.
   */
  userLocationGeoJSON?: GeoJSON.FeatureCollection;
  hasUserLocation?: boolean;
  /** The marker for the distance the delta chart is scrubbed to. Empty when none is. */
  scrubGeoJSON?: GeoJSON.FeatureCollection;
  /**
   * The map is tilted over terrain. The layers are the same and every width and
   * radius is drawn at `MAP_3D_SCALE`, nothing else changing.
   */
  terrain?: boolean;
  /**
   * The section's own slot in the section palette, the colour its list row and
   * its line on the activity map carry. The section line is dashed in it and the
   * picked attempt is solid in it. Absent, the base map's route and ink colours.
   */
  sectionColour?: string;
}

/**
 * The direction the section line's chevrons show, which the map key names. A
 * trim is about the bounds rather than a way of riding them, so it shows none.
 */
export function drawnSectionDirection(
  shownDirection: LineDirection | null | undefined,
  trimRange: { start: number; end: number } | null
): LineDirection | null {
  return trimRange ? null : (shownDirection ?? null);
}

/** Whether a change's pair is drawn: the line it drew is on the map. */
export function versionPairShown(layers: Pick<SectionMapLayers, 'afterGeoJSON'>): boolean {
  return layers.afterGeoJSON.type === 'Feature';
}

export function buildSectionSources(input: SectionLayerInput): Record<string, MapSourceSpec> {
  return {
    shadow: { kind: 'geojson', data: input.shadowGeoJSON },
    'version-after': { kind: 'geojson', data: input.afterGeoJSON },
    extension: { kind: 'geojson', data: input.extensionGeoJSON },
    // line-gradient addresses the line by line-progress, which needs line metrics;
    // the source stays the same in every mode and only the paint changes.
    section: { kind: 'geojson', data: input.sectionGeoJSON, lineMetrics: true },
    trimmed: { kind: 'geojson', data: input.trimmedGeoJSON },
    'all-traces': { kind: 'geojson', data: input.allTracesFeatureCollection },
    'highlighted-lap': { kind: 'geojson', data: input.highlightedLapGeoJSON },
    'highlighted-trace': { kind: 'geojson', data: input.highlightedTraceGeoJSON },
    endpoints: { kind: 'geojson', data: input.endpoints },
    [SCRUB_SOURCE_ID]: { kind: 'geojson', data: input.scrubGeoJSON ?? scrubMarkerCollection(null) },
    [DELTA_GAPS_SOURCE_ID]: { kind: 'geojson', data: input.deltaGapsGeoJSON },
    ...(input.userLocationGeoJSON
      ? { [USER_LOCATION_SOURCE_ID]: { kind: 'geojson' as const, data: input.userLocationGeoJSON } }
      : {}),
  };
}

export function buildSectionLayers(
  input: SectionLayerInput & {
    /** The colours of the base map drawn under the layers. */
    palette: MapPalette;
  }
): MapLayerSpec[] {
  const {
    palette,
    sectionContext,
    trimRange,
    hasExtension,
    showExtensionAndSection,
    trimCasingWidth,
    trimLineWidth,
    traceCasingWidth,
    traceLineWidth,
    deltaBands,
    shownDirection,
    highlightedTraceFilter,
    hasAllTraces,
    terrain = false,
    sectionColour,
  } = input;
  const attemptColour = sectionColour ?? palette.ink;
  const scale = terrain ? MAP_3D_SCALE : 1;
  const size = (px: number) => px * scale;

  const roundLine = { 'line-cap': 'round', 'line-join': 'round' };
  const traceVisible = hasAllTraces && !!highlightedTraceFilter;
  // A change's two lines are drawn alone: the line before it dashed, under the line it drew.
  const pairShown = versionPairShown(input);

  const layers: MapLayerSpec[] = [
    {
      id: 'shadow-line',
      type: 'line',
      source: 'shadow',
      layout: roundLine,
      paint: {
        'line-color': palette.muted,
        'line-width': size(pairShown ? 3 : 2),
        ...(pairShown ? { 'line-dasharray': [...SECTION_LINE_DASH] } : {}),
      },
    },
  ];

  if (showExtensionAndSection) {
    layers.push({
      id: 'extension-line',
      type: 'line',
      source: 'extension',
      layout: roundLine,
      paint: {
        'line-color': palette.muted,
        'line-opacity': hasExtension ? 1 : 0,
        'line-width': size(2),
      },
    });
  }

  // Activity lines go under the section's, so a shown attempt never hides the section.
  layers.push(
    {
      id: 'all-traces-casing',
      type: 'line',
      source: 'all-traces',
      filter: highlightedTraceFilter as unknown[] | undefined,
      layout: roundLine,
      paint: {
        'line-color': palette.casing,
        'line-width': size(traceCasingWidth),
        'line-opacity': traceVisible ? 1 : 0,
      },
    },
    {
      id: 'all-traces-line',
      type: 'line',
      source: 'all-traces',
      filter: highlightedTraceFilter as unknown[] | undefined,
      layout: roundLine,
      paint: {
        'line-color': attemptColour,
        'line-width': size(traceLineWidth),
        'line-opacity': traceVisible ? 1 : 0,
      },
    },
    // Undrawn and wide enough for a finger, so a tap finds an effort whichever one is shown.
    ...(input.effortsTappable && hasAllTraces
      ? [
          {
            id: SECTION_EFFORT_HIT_LAYER_ID,
            type: 'line' as const,
            source: 'all-traces',
            layout: roundLine,
            paint: { 'line-color': palette.ink, 'line-width': size(16), 'line-opacity': 0 },
          },
        ]
      : []),
    {
      id: 'highlighted-lap-casing',
      type: 'line',
      source: 'highlighted-lap',
      layout: roundLine,
      paint: { 'line-color': palette.casing, 'line-width': size(traceCasingWidth) },
    },
    {
      id: 'highlighted-lap-line',
      type: 'line',
      source: 'highlighted-lap',
      layout: roundLine,
      paint: { 'line-color': attemptColour, 'line-width': size(traceLineWidth) },
    },
    {
      id: 'highlighted-trace-casing',
      type: 'line',
      source: 'highlighted-trace',
      layout: roundLine,
      paint: { 'line-color': palette.casing, 'line-width': size(5) },
    },
    {
      id: 'highlighted-trace-line',
      type: 'line',
      source: 'highlighted-trace',
      layout: roundLine,
      paint: { 'line-color': attemptColour, 'line-width': size(4) },
    }
  );

  if (showExtensionAndSection) {
    layers.push(
      ...subjectLineLayers({
        idPrefix: 'section',
        source: 'section',
        palette,
        scale,
        context: sectionContext || pairShown,
        gradient: deltaBands ? lineBandExpression(deltaBands, palette) : null,
        color: sectionContext ? undefined : sectionColour,
        lineWidth: sectionContext ? 2 : 4,
        linePaint: {
          ...(!deltaBands && sectionColour && !sectionContext
            ? { 'line-dasharray': [...SECTION_LINE_DASH] }
            : {}),
          // Hidden, not unmounted, so the pair's toggle swaps paint and keeps every source.
          ...(pairShown ? { 'line-opacity': 0 } : {}),
        },
      })
    );
  }

  // Declared on both maps, so the line a change drew can be shown in fullscreen too.
  layers.push(
    ...subjectLineLayers({
      idPrefix: 'version-after',
      source: 'version-after',
      palette,
      scale,
      context: !pairShown,
      linePaint: { 'line-opacity': pairShown ? 1 : 0 },
    })
  );

  // Fullscreen draws the section as the base map's route line, at its width.
  layers.push(buildDeltaGapLayer(palette, size(showExtensionAndSection && sectionContext ? 2 : 4)));

  // Over the section line, whichever map draws it: the base map draws it in
  // fullscreen, from the same source.
  layers.push(
    buildDirectionLayer({
      id: 'section-direction',
      source: 'section',
      palette,
      direction: drawnSectionDirection(shownDirection, trimRange),
    })
  );

  layers.push(
    {
      id: 'trimmed-casing',
      type: 'line',
      source: 'trimmed',
      layout: roundLine,
      paint: {
        'line-color': palette.casing,
        'line-opacity': trimRange ? 1 : 0,
        'line-width': size(trimCasingWidth),
      },
    },
    {
      id: 'trimmed-line',
      type: 'line',
      source: 'trimmed',
      layout: roundLine,
      paint: {
        'line-color': palette.route,
        'line-opacity': trimRange ? 1 : 0,
        'line-width': size(trimLineWidth),
      },
    },
    ...buildEndpointLayers(palette, { scale }),
    ...buildScrubLayers(palette, scale)
  );

  if (input.userLocationGeoJSON)
    layers.push(...buildUserLocationLayers(!!input.hasUserLocation, palette, scale));

  return layers;
}

/**
 * Everything a section's map draws, and the extent it fits: the section, or the whole window
 * around it while its bounds are being extended.
 */
export function sectionMapSpecs(
  input: SectionLayerInput & {
    palette: MapPalette;
    /** The points the map frames. */
    extentCoords: readonly LngLat[];
  }
): MapSubjectSpecs {
  return {
    sources: buildSectionSources(input),
    layers: buildSectionLayers(input),
    images: ENDPOINT_AND_DIRECTION_IMAGES,
    interactiveLayers:
      input.effortsTappable && input.hasAllTraces ? [SECTION_EFFORT_HIT_LAYER_ID] : undefined,
    bounds: boundsOfLngLat(input.extentCoords, SECTION_MAP_BOUNDS_SPAN_SHARE),
  };
}
