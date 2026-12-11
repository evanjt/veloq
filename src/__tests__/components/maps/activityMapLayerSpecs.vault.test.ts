import {
  buildActivityLayers,
  buildActivitySources,
  buildFullscreenMatchedRouteLayers,
  buildFullscreenSectionLayers,
  buildFullscreenSectionSources,
  type ActivitySourceInput,
} from '@/features/maps/components/activityMapLayerSpecs';
import { composeBaseMapLayers } from '@/features/maps/lib/baseMapLayers';
import { mapPalette } from '@/theme';
import { MAP_3D_SCALE } from '@/features/maps/lib/mapLineWidths';
import type { MapLayerSpec } from '@/features/maps/lib/htmlBuilders';

const palette = mapPalette('light');

const EMPTY_COLLECTION: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

function layers(overrides: Record<string, unknown> = {}) {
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
  const found = layers(overrides).find((l) => l.id === id);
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

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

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
      expect(layers().some((l) => l.id === 'overlay-casing')).toBe(false);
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
      const ids = layers().map((l) => l.id);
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

    expect(Object.keys(buildActivitySources(input)).filter((k) => k.includes('boundar'))).toEqual(
      []
    );
  });
});
