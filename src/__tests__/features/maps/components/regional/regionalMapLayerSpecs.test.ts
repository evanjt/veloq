import {
  activityMarksData,
  buildRegionalLayers,
  buildRegionalSources,
  CLUSTER_CIRCLE_LAYER_ID,
  CLUSTER_SOURCE_ID,
  markColourExpression,
  RECENCY_FADE,
  recencyOpacityExpression,
  selectedRouteColor,
  SPIDER_POINT_LAYER_ID,
  UNCLUSTERED_POINT_LAYER_ID,
} from '@/features/maps/lib/regionalMapLayerSpecs';
import { createSurfacePatcher } from '@/features/maps/lib/mapSurfacePatch';
import type { MapGeoJSONData } from '@/features/maps/lib/htmlBuilders';
import { EMPTY_FEATURE_COLLECTION } from '@/features/maps/lib/coordinates';
import { SPORT_FAMILY_ORDER, sportMarkColour } from '@/shared/activity/sportCategories';
import { composite, contrastRatio } from '@/__tests__/__shared__/contrast';
import { mapPalette } from '@/theme';
import { HEATMAP_SOURCE_MINZOOM } from '@/features/maps/lib/heatmapTiles';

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

function marksSources(markersGeoJSON: MapGeoJSONData) {
  return buildRegionalSources({
    markersGeoJSON,
    sectionsGeoJSON: EMPTY_FEATURE_COLLECTION,
    routesGeoJSON: EMPTY_FEATURE_COLLECTION,
    userLocationGeoJSON: EMPTY_FEATURE_COLLECTION,
    routeGeoJSON: EMPTY_FEATURE_COLLECTION,
    spiderPointsGeoJSON: EMPTY_FEATURE_COLLECTION,
    spiderLinesGeoJSON: EMPTY_FEATURE_COLLECTION,
    heatmapEnabled: false,
    heatmapBase: 'light',
  });
}

function marksLayers(isDark: boolean, nowWallSeconds = 1_788_000_000) {
  return buildRegionalLayers({
    palette: mapPalette('light'),
    showActivities: true,
    showSections: false,
    showRoutes: false,
    showHeatmap: false,
    heatmapEnabled: false,
    hasSpider: true,
    hasUserLocation: false,
    hasRouteData: false,
    selectedActivityId: null,
    selectedSectionId: null,
    routeColor: '#000000',
    isDark,
    nowWallSeconds,
  });
}

/** Evaluate a `match` over `['get', 'family']` for one family, as the page would. */
function matchColour(expression: unknown[], family: string): unknown {
  const [, , ...rest] = expression;
  const fallback = rest.at(-1);
  for (let i = 0; i + 1 < rest.length; i += 2) {
    if (rest[i] === family) return rest[i + 1];
  }
  return fallback;
}

describe('the activity marks', () => {
  /**
   * Scenario: a filter change on the Map tab built a mark per kept activity in
   * JavaScript, and the surface patcher stringified the whole set into the page
   * script; a theme change built and sent it again for the colours.
   *
   * Expected behaviour: the marks source is the engine's URL for the key the
   * read answered, so the bytes the patcher serialises for it are the same for
   * a key over three activities as for one over three thousand. A theme change
   * moves the paint alone and sends no source.
   */
  it('is a URL, so the bytes the patcher serialises do not grow with activities', () => {
    // The keys the engine answers name the set by a hash of what it holds.
    const few = createSurfacePatcher().next({
      sources: marksSources(activityMarksData('9f0c3a71d2e4b685')),
      layers: [],
    });
    const many = createSurfacePatcher().next({
      sources: marksSources(activityMarksData('1b7e40c9a3d2f586')),
      layers: [],
    });

    const sent = few.sourceJson[CLUSTER_SOURCE_ID] ?? '';
    expect(sent).toContain('veloq-geo/activity-marks/9f0c3a71d2e4b685');
    expect(many.sourceJson[CLUSTER_SOURCE_ID]?.length).toBe(sent.length);
  });

  it('is the empty collection while the read has answered no key', () => {
    expect(activityMarksData(undefined)).toBe(EMPTY_FEATURE_COLLECTION);
    expect(activityMarksData('')).toBe(EMPTY_FEATURE_COLLECTION);
  });

  it('sends no source again for the same key, nor for a theme change', () => {
    const patcher = createSurfacePatcher();
    patcher.next({
      sources: marksSources(activityMarksData('9f0c3a71d2e4b685')),
      layers: marksLayers(false),
    });

    const again = patcher.next({
      sources: marksSources(activityMarksData('9f0c3a71d2e4b685')),
      layers: marksLayers(true),
    });

    expect(again.patch?.sources).toBeUndefined();
    expect(again.patch?.layers).toBeDefined();
  });

  it.each([false, true])('colours each mark and spider leg by its family, dark %s', (isDark) => {
    const layers = marksLayers(isDark);
    for (const id of [UNCLUSTERED_POINT_LAYER_ID, SPIDER_POINT_LAYER_ID]) {
      const colour = layers.find((l) => l.id === id)?.paint?.['circle-color'] as unknown[];
      expect(colour).toEqual(markColourExpression(isDark));
      for (const family of SPORT_FAMILY_ORDER) {
        expect(matchColour(colour, family)).toBe(sportMarkColour(family, isDark));
      }
      // A family a newer engine names reads as Other, as the map key does.
      expect(matchColour(colour, 'Paragliding')).toBe(sportMarkColour('Other', isDark));
    }
  });

  /**
   * Scenario: each mark fades with the age of its ride, from its wall-clock date.
   *
   * Expected behaviour: full at the clock the layers were built against, the
   * faintest a year before it and earlier, linear between, and both ends are
   * wall-clock seconds so no device offset enters.
   */
  it('fades a mark by its date over the year before now', () => {
    const now = 1_788_000_000;
    const year = 365 * 86_400;
    const layer = marksLayers(false, now).find((l) => l.id === UNCLUSTERED_POINT_LAYER_ID);
    const opacity = layer?.paint?.['circle-opacity'];

    expect(opacity).toEqual(recencyOpacityExpression(now));
    expect(opacity).toEqual([
      'interpolate',
      ['linear'],
      ['get', 'date'],
      now - year,
      RECENCY_FADE.oldest,
      now,
      RECENCY_FADE.newest,
    ]);
  });
});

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
    });
  });
});
