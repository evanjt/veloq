import {
  buildRegionalLayers,
  CLUSTER_CIRCLE_LAYER_ID,
  buildRegionalSources,
  selectedRouteColor,
} from '@/features/maps/components/regional/regionalMapLayerSpecs';
import { composite, contrastRatio } from '../../__shared__/contrast';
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
    expect((sources['heatmap-tiles'] as { minzoom: number }).minzoom).toBe(HEATMAP_SOURCE_MINZOOM);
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
