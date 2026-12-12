import {
  buildRegionalLayers,
  CLUSTER_CIRCLE_LAYER_ID,
  buildRegionalSources,
  selectedRouteColor,
  CLUSTER_SOURCE_ID,
  REGIONAL_INTERACTIVE_LAYERS,
  UNCLUSTERED_POINT_LAYER_ID,
} from '@/features/maps/lib/regionalMapLayerSpecs';
import { composite, contrastRatio } from '@/__tests__/__shared__/contrast';
import { mapPalette, type MapPalette } from '@/theme';
import { HEATMAP_SOURCE_MINZOOM } from '@/features/maps/lib/heatmapTiles';
import { OVERLAY_EDGE_MARGIN } from '@/features/maps/lib/mapLineWidths';
import type { MapLayerSpec, MapGeoJSONSourceSpec } from '@/features/maps/lib/htmlBuilders';
import { TRACE_ZOOM_THRESHOLD } from '@/features/maps/lib/mapBudgets';
import { buildMapSurfaceHtml } from '@/features/maps/lib/htmlBuilders';

const GROUNDS = ['#FFFFFF', '#F2EFE9', '#000000'];

function clusterLayers(mapStyle: 'light' | 'dark' | 'satellite') {
  const layers = buildRegionalLayers({
    palette: mapPalette(mapStyle),
    showActivities: true,
    showSections: false,
    showRoutes: false,
    showHeatmap: false,
    heatmapEnabled: false,
    hasSpider: false,
    hasUserLocation: false,
    hasRouteData: false,
    selectedActivityId: null,
    selectedSectionId: null,
    routeColor: '#000000',
  });
  const circle = layers.find((l) => l.id === CLUSTER_CIRCLE_LAYER_ID)!;
  const count = layers.find((l) => l.id === 'cluster-count')!;
  return {
    fill: circle.paint!['circle-color'] as string,
    alpha: circle.paint!['circle-opacity'] as number,
    ink: count.paint!['text-color'] as string,
  };
}

const SPORT = '#3B82F6';

const palette = mapPalette('light');

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const selectedOutline = (base: 'light' | 'dark' | 'satellite', showHeatmap: boolean) =>
  buildRegionalLayers({
    palette: mapPalette(base),
    showActivities: true,
    showSections: false,
    showRoutes: false,
    showHeatmap,
    heatmapEnabled: true,
    hasSpider: false,
    hasUserLocation: false,
    hasRouteData: true,
    selectedActivityId: 'a1',
    selectedSectionId: null,
    routeColor: SPORT,
  }).find((l) => l.id === 'selected-route-outline')?.paint?.['line-color'] as string;

const BASES = ['light', 'dark', 'satellite'] as const;

function paint(layers: { id: string; paint?: unknown }[], id: string): Record<string, unknown> {
  const layer = layers.find((l) => l.id === id);
  if (!layer) throw new Error(`no layer ${id}`);
  return (layer.paint ?? {}) as Record<string, unknown>;
}

function stopZooms(width: unknown): number[] {
  if (typeof width === 'number') return [];
  const [op, , input, ...stops] = width as unknown[];
  expect([op, input]).toEqual(['interpolate', ['zoom']]);
  return stops.filter((_, i) => i % 2 === 0) as number[];
}

function widthAt(width: unknown, zoom: number): number {
  if (typeof width === 'number') return width;
  const [, , , ...flat] = width as unknown[];
  const stops: [number, number][] = [];
  for (let i = 0; i < flat.length; i += 2) stops.push([flat[i] as number, flat[i + 1] as number]);
  if (zoom <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [z0, w0] = stops[i - 1];
    const [z1, w1] = stops[i];
    if (zoom <= z1) return w0 + ((w1 - w0) * (zoom - z0)) / (z1 - z0);
  }
  return stops[stops.length - 1][1];
}

function regional(palette: MapPalette, selectedSectionId: string | null = null) {
  return buildRegionalLayers({
    palette,
    showActivities: true,
    showSections: true,
    showRoutes: true,
    showHeatmap: true,
    heatmapEnabled: true,
    hasSpider: false,
    hasUserLocation: false,
    hasRouteData: false,
    selectedActivityId: null,
    selectedSectionId,
    selectedRouteId: null,
    routeColor: '#abcdef',
  });
}

const PAIRS = [
  ['sections-outline', 'sections-line'],
  ['routes-outline', 'routes-line'],
] as const;

const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

function clusterSource() {
  return buildRegionalSources({
    markersGeoJSON: empty,
    sectionsGeoJSON: empty,
    routesGeoJSON: empty,
    userLocationGeoJSON: empty,
    routeGeoJSON: empty,
    spiderPointsGeoJSON: empty,
    spiderLinesGeoJSON: empty,
    heatmapEnabled: false,
    heatmapBase: 'light',
  })[CLUSTER_SOURCE_ID] as MapGeoJSONSourceSpec;
}

function heatmapLayer(overrides: Partial<Parameters<typeof buildRegionalLayers>[0]> = {}) {
  return buildRegionalLayers({
    palette: mapPalette('light'),
    showActivities: true,
    showSections: true,
    showRoutes: false,
    showHeatmap: false,
    heatmapEnabled: true,
    hasSpider: false,
    hasUserLocation: false,
    hasRouteData: false,
    selectedActivityId: null,
    selectedSectionId: null,
    routeColor: '#ff0000',
    ...overrides,
  }).find((layer) => layer.id === 'heatmap-layer');
}

function layers(overrides: Partial<Parameters<typeof buildRegionalLayers>[0]> = {}) {
  return buildRegionalLayers({
    palette: mapPalette('light'),
    showActivities: true,
    showSections: true,
    showRoutes: false,
    showHeatmap: false,
    heatmapEnabled: false,
    hasSpider: false,
    hasUserLocation: false,
    hasRouteData: false,
    selectedActivityId: null,
    selectedSectionId: null,
    routeColor: '#ff0000',
    ...overrides,
  });
}

function sources() {
  return buildRegionalSources({
    markersGeoJSON: empty,
    sectionsGeoJSON: empty,
    routesGeoJSON: empty,
    userLocationGeoJSON: empty,
    routeGeoJSON: empty,
    spiderPointsGeoJSON: empty,
    spiderLinesGeoJSON: empty,
    heatmapEnabled: false,
    heatmapBase: 'light',
  });
}

function layersRegionalOneDotPerActivity(selectedActivityId: string | null = null) {
  return buildRegionalLayers({
    palette: mapPalette('light'),
    showActivities: true,
    showSections: false,
    showRoutes: false,
    showHeatmap: false,
    heatmapEnabled: false,
    hasSpider: false,
    hasUserLocation: false,
    hasRouteData: false,
    selectedActivityId,
    selectedSectionId: null,
    routeColor: '#000000',
  });
}

interface Reading {
  selectedActivityId: string | null;
  isSelected: boolean;
}

const READINGS: Reading[] = [
  { selectedActivityId: null, isSelected: false },
  { selectedActivityId: 'a1', isSelected: true },
  { selectedActivityId: 'a1', isSelected: false },
];

function paintOf(id: string, selectedActivityId: string | null = null): Record<string, unknown> {
  const layer = layersRegionalOneDotPerActivity(selectedActivityId).find((l) => l.id === id);
  if (!layer) throw new Error(`no layer ${id}`);
  return (layer as { paint: Record<string, unknown> }).paint;
}

function valueAt(expr: unknown, zoom: number, isSelected = false): number {
  if (typeof expr === 'number') return expr;
  const parts = expr as unknown[];
  if (parts[0] === 'case') return valueAt(isSelected ? parts[2] : parts[3], zoom, isSelected);
  if (parts[0] !== 'interpolate') throw new Error(`cannot read ${JSON.stringify(expr)}`);
  const stops: [number, number][] = [];
  for (let i = 3; i < parts.length; i += 2) {
    stops.push([parts[i] as number, valueAt(parts[i + 1], zoom, isSelected)]);
  }
  if (zoom <= stops[0][0]) return stops[0][1];
  const last = stops[stops.length - 1];
  if (zoom >= last[0]) return last[1];
  for (let i = 1; i < stops.length; i++) {
    const [z0, r0] = stops[i - 1];
    const [z1, r1] = stops[i];
    if (zoom <= z1) return r0 + ((zoom - z0) / (z1 - z0)) * (r1 - r0);
  }
  return last[1];
}

function radiusAt(id: string, zoom: number, reading: Reading = READINGS[0]): number {
  const paint = paintOf(id, reading.selectedActivityId);
  return valueAt(paint['circle-radius'], zoom, reading.isSelected);
}

function drawnSizeAt(id: string, zoom: number, reading: Reading): number {
  const paint = paintOf(id, reading.selectedActivityId);
  return (
    valueAt(paint['circle-radius'], zoom, reading.isSelected) +
    valueAt(paint['circle-stroke-width'] ?? 0, zoom, reading.isSelected)
  );
}

function layersRegionalRoutesLayer(showRoutes: boolean) {
  return buildRegionalLayers({
    palette: mapPalette('light'),
    showActivities: true,
    showSections: true,
    showRoutes,
    showHeatmap: false,
    heatmapEnabled: false,
    hasSpider: false,
    hasUserLocation: false,
    hasRouteData: false,
    selectedActivityId: null,
    selectedSectionId: null,
    routeColor: '#fff',
  });
}

describe('regionalMapLayerSpecs', () => {
  /**
   * Scenario: the regional map draws each activity cluster as a teal disc with
   * its count inside, over a light, dark or satellite basemap.
   *
   * Expected behaviour: the count reaches 4.5:1 against the disc as it actually
   * shows, the fill at its opacity over whatever ground lies beneath it.
   */

  // The light basemap's paper, plain white, and black standing in for the
  // darkest a dark or satellite basemap gets.

  describe.each(['light', 'dark', 'satellite'] as const)(
    'the cluster count on the %s basemap',
    (mapStyle) => {
      it.each(GROUNDS)('reaches 4.5:1 against the disc over %s', (ground) => {
        const { fill, alpha, ink } = clusterLayers(mapStyle);
        expect(contrastRatio(ink, composite(fill, ground, alpha))).toBeGreaterThanOrEqual(4.5);
      });
    }
  );

  /**
   * Scenario: the engine draws heatmap tiles from zoom 1, and the regional map
   * declares its raster source from zoom 0.
   *
   * Expected behaviour: the source minzoom constant is 0 and the regional source
   * declares it, so a library zoomed out to z1 to z4 still draws its heatmap.
   */

  describe('heatmap source minzoom', () => {
    it('is zero', () => {
      expect(HEATMAP_SOURCE_MINZOOM).toBe(0);
    });

    vaultIt('matches what the regional source declares', () => {
      const sources = buildRegionalSources({ heatmapEnabled: true } as never);
      expect((sources['heatmap-tiles'] as { minzoom: number }).minzoom).toBe(
        HEATMAP_SOURCE_MINZOOM
      );
    });
  });

  describe('selectedRouteColour', () => {
    /**
     * Scenario: the selected activity's line on the global map switches from its
     * sport colour to a fallback while the heatmap is drawn underneath it. The
     * switch read whether the heatmap was available, not whether it was on the map,
     * so an athlete who hid the heatmap on the map still got the fallback.
     *
     * Expected behaviour: the fallback only while the heatmap is actually drawn,
     * and the fallback is the base map's own ink, which its casing is drawn for.
     */

    describe('the selected line colour on the global map', () => {
      it('is the sport colour when the heatmap is hidden on the map', () => {
        expect(selectedRouteColor(SPORT, { enabled: true, shown: false }, palette)).toBe(SPORT);
      });

      it('is the sport colour when the heatmap is off in settings', () => {
        expect(selectedRouteColor(SPORT, { enabled: false, shown: false }, palette)).toBe(SPORT);
        expect(selectedRouteColor(SPORT, { enabled: false, shown: true }, palette)).toBe(SPORT);
      });

      vaultIt.each(['light', 'dark', 'satellite'] as const)(
        'switches to the %s base map ink while the heatmap is drawn',
        (base) => {
          const drawn = mapPalette(base);
          expect(selectedRouteColor(SPORT, { enabled: true, shown: true }, drawn)).toBe(drawn.ink);
        }
      );
    });

    describe('the selected line against its casing', () => {
      it.each(['light', 'dark', 'satellite'] as const)(
        'has an opaque casing and a 3:1 line over the heatmap on %s',
        (base) => {
          const line = selectedRouteColor(SPORT, { enabled: true, shown: true }, mapPalette(base));
          const casing = selectedOutline(base, true);
          expect(casing).toMatch(/^#[0-9A-Fa-f]{6}$/);
          expect(contrast(line, casing)).toBeGreaterThanOrEqual(3);
        }
      );

      vaultIt('edges a sport-coloured line when the heatmap is hidden', () => {
        expect(selectedOutline('light', false)).toBe(mapPalette('light').edge);
      });
    });
  });
});

vaultDescribe('regionalMapLayerSpecs', () => {
  /**
   * Scenario: the Map tab draws section and route lines over the ground, the
   * heat and the imagery.
   *
   * Expected behaviour: every section and route line sits on the base's edge,
   * wider than the line at every zoom, whether or not anything is selected.
   */

  /** The zooms a width expression names a stop at, or none for a constant. */

  /** A constant width, or a linear zoom ramp read at `zoom` as MapLibre reads it. */

  describe('the Map tab overlay lines on the flat map', () => {
    it.each(BASES)('edge every section and route line on the %s base', (base) => {
      const palette = mapPalette(base);
      const layers: MapLayerSpec[] = regional(palette);

      for (const [outlineId, lineId] of PAIRS) {
        const outline = paint(layers, outlineId);
        const line = paint(layers, lineId);
        expect(outline['line-color']).toBe(palette.edge);
        expect(outline['line-opacity']).toBe(1);
        const zooms = [...stopZooms(line['line-width']), ...stopZooms(outline['line-width'])];
        expect(zooms.length).toBeGreaterThan(0);
        for (const zoom of zooms) {
          expect(widthAt(outline['line-width'], zoom)).toBeCloseTo(
            widthAt(line['line-width'], zoom) + OVERLAY_EDGE_MARGIN
          );
        }
      }
    });

    it('draws a section line about 2 px wide at zoom 6 and 4 px at zoom 18', () => {
      const width = paint(regional(mapPalette('satellite')), 'sections-line')['line-width'];

      expect(widthAt(width, 6)).toBeGreaterThanOrEqual(2);
      expect(widthAt(width, 18)).toBeGreaterThanOrEqual(4);
    });

    it('keeps the edge under the sections a selection leaves, and raises the pick on the casing', () => {
      const palette = mapPalette('light');
      const outline = paint(regional(palette, 's1'), 'sections-outline');

      expect(outline['line-color']).toEqual([
        'case',
        ['==', ['get', 'id'], 's1'],
        palette.casing,
        palette.edge,
      ]);
      const width = outline['line-width'] as unknown[];
      expect(width[0]).toBe('case');
      expect(width[3]).toBeGreaterThan(0);
    });

    it('hides the edges with the layers they sit under', () => {
      const layers = buildRegionalLayers({
        palette: mapPalette('light'),
        showActivities: true,
        showSections: false,
        showRoutes: false,
        showHeatmap: false,
        heatmapEnabled: false,
        hasSpider: false,
        hasUserLocation: false,
        hasRouteData: false,
        selectedActivityId: null,
        selectedSectionId: null,
        routeColor: '#abcdef',
      });

      expect(paint(layers, 'sections-outline')['line-opacity']).toBe(0);
      expect(paint(layers, 'routes-outline')['line-opacity']).toBe(0);
    });
  });

  /**
   * Scenario: zoom the global map in until the activities come out of the
   * consolidated number.
   *
   * Expected behaviour: the count and the points it stands for are never on
   * screen together. The cluster source clustered to zoom 14 while the start
   * points drew from 11, so between the two every ride was a coloured point with
   * its own cluster circle painted over it.
   */

  describe('the handover from the cluster count to the activities own points', () => {
    it('stops clustering at the zoom below the one the points appear at', () => {
      expect(clusterSource().clusterMaxZoom).toBe(TRACE_ZOOM_THRESHOLD - 1);
    });

    it('leaves no zoom drawing both', () => {
      const maxZoom = clusterSource().clusterMaxZoom as number;
      // MapLibre clusters at every zoom up to and including `clusterMaxZoom`,
      // and the start points carry a radius from `TRACE_ZOOM_THRESHOLD` up.
      for (let zoom = 0; zoom <= 22; zoom++) {
        const clustered = zoom <= maxZoom;
        const startPoints = zoom >= TRACE_ZOOM_THRESHOLD;
        expect(clustered && startPoints).toBe(false);
      }
    });
  });

  /**
   * Scenario: the regional map adds its heatmap layer whenever the heatmap is
   * available and hides it, when the athlete has it switched off, by setting
   * `raster-opacity` to zero. A raster layer at zero opacity keeps
   * `visibility: visible`, so MapLibre requests every tile in the viewport and
   * paints them invisibly.
   *
   * Expected behaviour: the layer is hidden through `visible`, the way every
   * other layer in this builder is, and `raster-opacity` stays at one, since the
   * tiles carry each base's opaque heat steps. The source stays declared either
   * way: keeping it mounted and flipping visibility is the house rule for
   * MapLibre sources here.
   */

  describe('the regional map heatmap layer', () => {
    it('is hidden through visible, not by a zero opacity that still fetches', () => {
      const layer = heatmapLayer({ showHeatmap: false });

      expect(layer?.visible).toBe(false);
      expect(layer?.paint?.['raster-opacity']).not.toBe(0);
    });

    it.each(['light', 'dark', 'satellite'] as const)(
      'is shown at full opacity over the %s base when the heatmap is on',
      (base) => {
        const layer = heatmapLayer({ showHeatmap: true, palette: mapPalette(base) });

        expect(layer?.visible).toBe(true);
        expect(layer?.paint?.['raster-opacity']).toBe(1);
      }
    );

    it('is hidden the way every other layer in this builder is', () => {
      const hidden = buildRegionalLayers({
        palette: mapPalette('light'),
        showActivities: false,
        showSections: true,
        showRoutes: false,
        showHeatmap: false,
        heatmapEnabled: true,
        hasSpider: false,
        hasUserLocation: false,
        hasRouteData: false,
        selectedActivityId: null,
        selectedSectionId: null,
        routeColor: '#ff0000',
      }).filter((layer) => layer.visible === false);

      expect(hidden.map((layer) => layer.id)).toContain('heatmap-layer');
      expect(hidden.length).toBeGreaterThan(1);
    });

    it('keeps the same opacity whether it is shown or not, so only visibility toggles', () => {
      expect(heatmapLayer({ showHeatmap: false })?.paint?.['raster-opacity']).toBe(
        heatmapLayer({ showHeatmap: true })?.paint?.['raster-opacity']
      );
    });

    it('is not added at all where the heatmap is unavailable', () => {
      expect(heatmapLayer({ heatmapEnabled: false })).toBeUndefined();
    });

    it('leaves the source declared, so the layer has something to read', () => {
      const sources = buildRegionalSources({
        markersGeoJSON: empty,
        sectionsGeoJSON: empty,
        routesGeoJSON: empty,
        userLocationGeoJSON: empty,
        routeGeoJSON: empty,
        spiderPointsGeoJSON: empty,
        spiderLinesGeoJSON: empty,
        heatmapEnabled: true,
        heatmapBase: 'light',
      });

      expect(sources['heatmap-tiles']).toBeDefined();
    });
  });

  /**
   * Scenario: the regional map used to draw every activity in the window as a
   * line built from its route signature, stride-sampled on top of that. The
   * selected route is built from the full coordinates, so tapping a trace painted
   * a second line that sat off to the side of the first, and the coverage the
   * traces stood for is what the heatmap already draws from disk tiles.
   *
   * Expected behaviour: no traces layer, no `activity-traces` source, and nothing
   * uploaded for either. The clustered activity points and the selected route
   * stay, because a tap needs the first and the tap's answer is the second. Every source the
   * builder declares still has a reader.
   */

  describe('the regional map draws no activity traces', () => {
    it('declares no activity-traces source', () => {
      expect(Object.keys(sources())).not.toContain('activity-traces');
    });

    it('has no layer reading one', () => {
      expect(layers().filter((l) => l.source === 'activity-traces')).toEqual([]);
      expect(layers().filter((l) => l.id.startsWith('activity-traces'))).toEqual([]);
    });

    it('still marks each activity from the one clustered source, which is what a tap needs', () => {
      const point = layers().find((l) => l.id === 'unclustered-point');

      expect(point?.source).toBe('activity-clusters');
      expect(Object.keys(sources())).not.toContain('activity-start-points');
    });

    it("still paints the selected route, which is the tap's answer", () => {
      expect(Object.keys(sources())).toContain('selected-route');
      expect(layers().some((l) => l.source === 'selected-route')).toBe(true);
    });

    /**
     * `MapLayerSpec` had no `minzoom`, so a layer that declared one would have had
     * it dropped on the floor by the page builder and drawn at every zoom.
     */
    it('carries a layer minzoom into the page the builder writes', () => {
      const html = buildMapSurfaceHtml({
        style: 'light',
        camera: { center: [0, 0], zoom: 10 },
        interaction: {},
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);

      expect(html).toContain('spec.minzoom');
    });

    it('leaves no source without a reader, which is how the traces were uploaded for nothing', () => {
      const declared = Object.keys(sources());
      const read = new Set(layers().map((l) => l.source));

      expect(declared.filter((id) => !read.has(id))).toEqual([]);
    });
  });

  describe('regionalOneDotPerActivity', () => {
    /**
     * Scenario: the global map used to draw one circle per activity from two
     * sources: `unclustered-point` at the bounds centre and a second layer at the
     * first GPS coordinate, ramped to nothing on either side of the handover.
     * Zeroing a circle's radius left its stroke, which MapLibre paints as a filled
     * disc of the stroke width, so the hidden dot still drew as a speck.
     *
     * Expected behaviour: one source and one layer draw the dot, at every zoom
     * and never none. The cluster source's points sit at the activity's start, so
     * the dot is the one a tap needs.
     */

    /** Which feature a paint value is read for: the selected activity or any other. */

    /**
     * A paint value read at one zoom for one feature: a number, a selection
     * `case`, or a linear `interpolate` on zoom whose stops may be either.
     */

    /** What the renderer paints: the circle and its stroke, zero only when both are. */

    describe('the global map draws one dot per activity', () => {
      const zooms = Array.from({ length: 45 }, (_, i) => i * 0.5);
      const cases = zooms.flatMap((zoom) => READINGS.map((reading) => [zoom, reading] as const));

      it('has no second layer for the activity dot', () => {
        const ids = layersRegionalOneDotPerActivity().map((l) => l.id);

        expect(ids).not.toContain('start-point-outer');
        expect(
          layersRegionalOneDotPerActivity().filter((l) => l.source === 'activity-start-points')
        ).toEqual([]);
      });

      it.each(cases)(
        'draws a filled dot at zoom %s, a lone unclustered ride included (%o)',
        (zoom, reading) => {
          expect(radiusAt(UNCLUSTERED_POINT_LAYER_ID, zoom, reading)).toBeGreaterThan(0);
          expect(drawnSizeAt(UNCLUSTERED_POINT_LAYER_ID, zoom, reading)).toBeGreaterThan(0);
        }
      );

      it('keeps the dot at and above the old handover zoom', () => {
        expect(radiusAt(UNCLUSTERED_POINT_LAYER_ID, TRACE_ZOOM_THRESHOLD)).toBeGreaterThan(0);
        expect(radiusAt(UNCLUSTERED_POINT_LAYER_ID, TRACE_ZOOM_THRESHOLD + 4)).toBeGreaterThan(0);
      });
    });

    describe('the dot the athlete sees is the dot a tap hits', () => {
      it('answers a tap from the unclustered layer, the only activity dot', () => {
        expect(REGIONAL_INTERACTIVE_LAYERS).toContain(UNCLUSTERED_POINT_LAYER_ID);
        expect(REGIONAL_INTERACTIVE_LAYERS).not.toContain('start-point-outer');
      });
    });
  });

  describe('regionalRoutesLayer', () => {
    /**
     * Scenario: route lines share the regional map with sections.
     *
     * Expected behaviour: the routes source is declared whether or not the layer is shown,
     * the line layer is toggled through `visible`, and it draws under the section lines.
     */

    describe('regional routes layer', () => {
      it('keeps the routes source declared with an empty collection', () => {
        const sources = buildRegionalSources({
          markersGeoJSON: empty,
          sectionsGeoJSON: empty,
          routesGeoJSON: empty,
          userLocationGeoJSON: empty,
          routeGeoJSON: empty,
          spiderPointsGeoJSON: empty,
          spiderLinesGeoJSON: empty,
          heatmapEnabled: false,
          heatmapBase: 'light',
        });
        expect(sources.routes).toEqual({ kind: 'geojson', data: empty });
      });

      it('toggles the line layer by visibility and draws it under the sections', () => {
        const on = layersRegionalRoutesLayer(true);
        const off = layersRegionalRoutesLayer(false);
        expect(on.find((l) => l.id === 'routes-line')?.visible).toBe(true);
        expect(off.find((l) => l.id === 'routes-line')?.visible).toBe(false);
        const ids = on.map((l) => l.id);
        expect(ids.indexOf('routes-line')).toBeLessThan(ids.indexOf('sections-outline'));
      });
    });

    describe('regional section line colour', () => {
      it('reads the slot each section feature carries through the palette match', () => {
        const line = layersRegionalRoutesLayer(true).find((l) => l.id === 'sections-line');
        const colour = (line?.paint as Record<string, unknown>)['line-color'] as unknown[];
        const slots = mapPalette('light').layer.sections;

        expect(colour.slice(0, 2)).toEqual(['match', ['get', 'colorIndex']]);
        slots.forEach((hue) => expect(colour.slice(2, 2 + 2 * slots.length)).toContain(hue));
        expect(colour[colour.length - 1]).toBe(slots[0]);
      });
    });
  });
});
