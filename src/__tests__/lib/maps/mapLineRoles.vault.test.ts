/**
 * Expected behaviour: a detail map draws its subject in the base's route colour
 * whatever the sport, on the base's casing. Context (the matched route, other
 * attempts, the parts outside a highlighted section) is the base's muted colour
 * rather than a fainter subject. Selection marks (the highlighted attempt, the
 * scrub cursor, the finish square) are the base's ink. The start is the base's
 * start colour, a record is the base's record colour, and a section badge is a
 * disc in its section's hue carrying its number in that slot's ink.
 */

import { colourIndexExpression, mapPalette, sectionNumberInk, type MapPalette } from '@/theme';
import {
  buildActivityLayers,
  buildFullscreenMatchedRouteLayers,
  buildFullscreenSectionLayers,
} from '@/features/maps/components/activityMapLayerSpecs';
import { buildRegionalLayers } from '@/features/maps/components/regional/regionalMapLayerSpecs';
import { composeBaseMapLayers } from '@/features/maps/lib/baseMapLayers';
import { buildEndpointLayers } from '@/features/maps/lib/endpointLayers';
import { buildUserLocationLayers } from '@/features/maps/lib/userLocationLayer';
import {
  sectionCreationLinePaint,
  sectionCreationMarkerPaint,
} from '@/features/maps/lib/sectionCreationPaint';
import { buildSectionLayers } from '@/features/routes/components/sectionMapLayerSpecs';
import { buildRouteLayers } from '@/features/routes/components/routeMapLayerSpecs';
import type { MapLayerSpec } from '@/features/maps/lib/htmlBuilders';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));

const BASES = ['light', 'dark', 'satellite'] as const;
const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

function paint(layers: MapLayerSpec[], id: string): Record<string, unknown> {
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
    shadowGeoJSON: empty,
    extensionGeoJSON: empty,
    sectionGeoJSON: empty,
    trimmedGeoJSON: empty,
    allTracesFeatureCollection: empty,
    highlightedLapGeoJSON: empty,
    highlightedTraceGeoJSON: empty,
    highlightedTraceFilter: ['==', 'id', 'a'],
    hasAllTraces: true,
    endpoints: empty,
    sectionContext,
    trimRange: { start: 0, end: 1 },
    hasExtension: true,
    showExtensionAndSection: true,
    trimCasingWidth: 5,
    trimLineWidth: 4,
    traceCasingWidth: 5,
    traceLineWidth: 4,
    deltaBands: null,
    deltaGapsGeoJSON: empty,
  } as unknown as Parameters<typeof buildSectionLayers>[0]);
}

describe.each(BASES)('on the %s base', (base) => {
  const palette = mapPalette(base);

  it('marks the start in the start colour and the finish in ink, on the casing', () => {
    const layers = buildEndpointLayers(palette);
    expect(paint(layers, 'endpoint-border')['circle-color']).toBe(palette.casing);
    const fill = paint(layers, 'endpoint-fill')['circle-color'] as unknown[];
    expect(fill[2]).toBe(palette.start);
    expect(fill[3]).toBe(palette.ink);
    expect(paint(layers, 'endpoint-icon')['icon-color']).toBe(palette.casing);
  });

  it('draws the scrub cursor as an ink dot ringed in the casing', () => {
    const layers = activity(palette, null);
    expect(paint(layers, 'highlight-fill')['circle-color']).toBe(palette.ink);
    expect(paint(layers, 'highlight-border')['circle-color']).toBe(palette.casing);
  });

  it('draws the activity line in the route colour on the casing', () => {
    const layers = activity(palette, null);
    expect(paint(layers, 'route-casing')['line-color']).toBe(palette.casing);
    expect(paint(layers, 'route-line')['line-color']).toBe(palette.route);
    expect(paint(layers, 'route-line')['line-opacity']).toBe(1);
  });

  it('mutes the activity line by colour, not opacity, while a section is highlighted', () => {
    const layers = activity(palette, 's1');
    expect(paint(layers, 'route-line')['line-color']).toBe(palette.muted);
    expect(paint(layers, 'route-line')['line-opacity']).toBe(1);
    // The highlighted section keeps its own hue rather than turning to ink, so it still reads
    // as the slot the list names; only the others are muted.
    const portion = paint(layers, 'portion-line')['line-color'] as unknown[];
    expect(JSON.stringify(portion[2])).toContain('colorIndex');
    expect(JSON.stringify(portion[2])).toContain(palette.layer.sections[0]);
    expect(portion[3]).toBe(palette.muted);
  });

  it('draws section portions in the section hue, a record included, on the base edge', () => {
    const hue = colourIndexExpression(palette.layer.sections, ['get', 'colorIndex']);
    const layers = activity(palette, null);
    expect(paint(layers, 'portion-line')['line-color']).toEqual(hue);
    expect(paint(layers, 'portion-casing')['line-color']).toBe(palette.edge);
    const fullscreen = buildFullscreenSectionLayers(true, palette);
    expect(paint(fullscreen, 'fullscreen-portion-line')['line-color']).toEqual(hue);
    expect(paint(fullscreen, 'fullscreen-portion-casing')['line-color']).toBe(palette.edge);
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
    expect(paint(layers, 'section-marker-circle')['circle-color']).toEqual(hue);
    expect(paint(layers, 'section-marker-circle')['circle-stroke-color']).toBe(palette.edge);
    expect(paint(layers, 'section-marker-border')['circle-color']).toBe(palette.edge);
    expect(paint(layers, 'section-marker-label')['text-color']).toEqual(ink);
    expect(paint(layers, 'section-marker-pr-icon')['icon-color']).toBe(palette.record);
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
    expect(paint(layers, 'section-line')['line-color']).toBe(palette.route);
    expect(paint(layers, 'section-casing')['line-color']).toBe(palette.casing);
    expect(paint(layers, 'trimmed-line')['line-color']).toBe(palette.route);
    expect(paint(layers, 'extension-line')['line-color']).toBe(palette.muted);
    expect(paint(layers, 'shadow-line')['line-color']).toBe(palette.muted);
    for (const id of ['all-traces', 'highlighted-lap', 'highlighted-trace']) {
      expect(paint(layers, `${id}-line`)['line-color']).toBe(palette.ink);
      expect(paint(layers, `${id}-casing`)['line-color']).toBe(palette.casing);
    }
  });

  it('draws the route line in route, other attempts in muted and the pick in ink', () => {
    const build = (routeContext: boolean) =>
      buildRouteLayers({ palette, routeContext, fadedFilter: undefined, includeRoute: true });
    const layers = build(false);
    expect(paint(layers, 'route-line')['line-color']).toBe(palette.route);
    expect(paint(layers, 'faded-traces-line')['line-color']).toBe(palette.muted);
    expect(paint(layers, 'faded-traces-line')['line-opacity']).toBeUndefined();
    expect(paint(layers, 'highlighted-line')['line-color']).toBe(palette.ink);
    expect(paint(layers, 'highlighted-casing')['line-color']).toBe(palette.casing);
    const picked = build(true);
    expect(paint(picked, 'route-line')['line-color']).toBe(palette.muted);
    expect(paint(picked, 'route-line')['line-opacity']).toBeUndefined();
  });

  it('mutes the section line by colour while an attempt is shown', () => {
    const layers = section(palette, true);
    expect(paint(layers, 'section-line')['line-color']).toBe(palette.muted);
    expect(paint(layers, 'section-line')['line-opacity']).toBeUndefined();
    expect(paint(layers, 'section-casing')['line-opacity']).toBe(0);
  });

  it('draws the fullscreen subject in route, or muted when it is context', () => {
    const input = { palette, underRouteLayers: [], overlayLayers: [], userLocationLayers: [] };
    expect(paint(composeBaseMapLayers(input), 'route-line')['line-color']).toBe(palette.route);
    expect(
      paint(composeBaseMapLayers({ ...input, routeContext: true }), 'route-line')['line-color']
    ).toBe(palette.muted);
  });

  it('draws the fullscreen subject in the ramp the inline map draws, when it is banded', () => {
    const ramp = ['step', ['line-progress'], palette.div['warm-1'], 0.5, palette.div.mid];
    const input = { palette, underRouteLayers: [], overlayLayers: [], userLocationLayers: [] };
    const banded = paint(composeBaseMapLayers({ ...input, routeGradient: ramp }), 'route-line');
    expect(banded['line-gradient']).toEqual(ramp);
    expect(banded['line-color']).toBeUndefined();
  });

  it('draws the location dot in the location colour', () => {
    const layers = buildUserLocationLayers(true, palette);
    expect(paint(layers, 'user-location-inner')['circle-color']).toBe(palette.location);
    expect(paint(layers, 'user-location-outer')['circle-color']).toBe(palette.location);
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
    expect(paint(layers, 'cluster-circles')['circle-color']).toBe(palette.route);
    expect(paint(layers, 'cluster-count')['text-color']).toBe(palette.badgeInk);
    expect(paint(layers, 'selected-route-outline')['line-color']).toBe(palette.edge);
  });
});
