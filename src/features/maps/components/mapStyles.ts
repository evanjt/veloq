// Shared map style definitions and constants
// All sources are commercially licensed (MIT, BSD, OGD, CC BY, Public Domain)

import { nativeTileUrls, registerCompositeSource } from '@/features/maps/lib/tileTransport';
import { TERRAIN_UPSTREAM_TEMPLATE } from '@/features/maps/lib/terrainTemplate';
import { BASE_MAP_ATTRIBUTION, MAP_SOURCE_CREDITS } from '@/features/maps/lib/mapSourceCredits';
import {
  GLOBAL_MAXZOOM,
  REGIONS_LAYER_MINZOOM,
  REGIONS_MINZOOM,
  SATELLITE_GLOBAL_SOURCE,
  SATELLITE_REGIONS_SOURCE,
  satelliteProviders,
  type CombinedSatelliteMapStyle,
} from '@/features/maps/styles/satelliteComposites';
import { SATELLITE_SOURCES, SATELLITE_TILE_SIZE } from '@/features/maps/styles/satelliteSources';
import { mapLayerColors } from '@/theme';

export {
  SATELLITE_SOURCES,
  SATELLITE_TILE_SIZE,
  type SatelliteSourceId,
} from '@/features/maps/styles/satelliteSources';
export { satelliteProviders } from '@/features/maps/styles/satelliteComposites';
export { getCombinedSatelliteAttribution } from '@/features/maps/lib/satelliteAttribution';
export {
  rewriteBundledAssets,
  rewriteGroundRasterUrls,
  rewriteSatelliteUrls,
  rewriteVectorUrls,
} from '@/features/maps/lib/styleUrls';

/** A style that is drawn: it keys the palette, attribution and snapshot caches. */
export type MapStyleType = 'light' | 'dark' | 'satellite';

/** A style the athlete can choose; smart resolves to a drawn style at render. */
export type MapStyleChoice = MapStyleType | 'smart';

/** The basemap smart draws where imagery is not sharp. */
export type SmartFallback = 'theme' | 'light' | 'dark';

export function getCombinedSatelliteStyle(): CombinedSatelliteMapStyle {
  const regionsMaxzoom = Math.max(
    ...satelliteProviders(SATELLITE_REGIONS_SOURCE).map((p) => p.maxZoom)
  );
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    // Each source's `tiles` is the global imagery's upstream template, which
    // is what a page with no engine behind it draws. The engine's URLs
    // replace it in `rewriteSatelliteUrls`.
    sources: {
      [SATELLITE_GLOBAL_SOURCE]: {
        type: 'raster',
        tiles: SATELLITE_SOURCES.eox.tiles,
        tileSize: SATELLITE_TILE_SIZE,
        maxzoom: GLOBAL_MAXZOOM,
      },
      [SATELLITE_REGIONS_SOURCE]: {
        type: 'raster',
        tiles: SATELLITE_SOURCES.eox.tiles,
        tileSize: SATELLITE_TILE_SIZE,
        minzoom: REGIONS_MINZOOM,
        maxzoom: regionsMaxzoom,
      },
    },
    layers: [
      // Dark background so empty tile areas show dark blue instead of white
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': mapLayerColors.basemapBackground },
      },
      {
        id: 'satellite-layer-global',
        type: 'raster',
        source: SATELLITE_GLOBAL_SOURCE,
        minzoom: 0,
        maxzoom: 22,
      },
      {
        id: 'satellite-layer-regions',
        type: 'raster',
        source: SATELLITE_REGIONS_SOURCE,
        minzoom: REGIONS_LAYER_MINZOOM,
        maxzoom: 22,
      },
    ],
  };
}

/**
 * The satellite sources whose 404 is a tile outside every region's coverage.
 * The global layer beneath still draws there, so such a 404 leaves no hole in
 * the picture.
 */
export function regionalSatelliteSourceIds(): string[] {
  return [SATELLITE_REGIONS_SOURCE];
}

// Check if a style should use dark UI elements
export function isDarkStyle(style: MapStyleType): boolean {
  return style === 'dark' || style === 'satellite';
}

/** The status bar glyphs over a full-bleed map: they contrast with the style drawn beneath. */
export function statusBarStyleForMap(style: MapStyleType): 'light' | 'dark' {
  return isDarkStyle(style) ? 'light' : 'dark';
}

// Satellite is skipped while it cannot be drawn, so a tap always changes the basemap
export function getNextStyle(
  current: MapStyleType,
  { satellite }: { satellite: boolean }
): MapStyleType {
  if (current === 'light') return 'dark';
  if (current === 'dark') return satellite ? 'satellite' : 'light';
  return 'light';
}

// The toggle's glyph names the style a tap draws, so it takes that style
export function getStyleIcon(
  target: MapStyleType
): 'weather-night' | 'satellite-variant' | 'weather-sunny' {
  if (target === 'dark') return 'weather-night';
  if (target === 'satellite') return 'satellite-variant';
  return 'weather-sunny';
}

// Attribution text for each map source
export const MAP_ATTRIBUTIONS: Record<MapStyleType, string> = {
  light: BASE_MAP_ATTRIBUTION,
  dark: BASE_MAP_ATTRIBUTION,
  satellite: MAP_SOURCE_CREDITS.eox.shortCredit, // Default, updated dynamically
};

/**
 * Hand the engine the satellite composites and their regional members, before
 * any style is resolved. Launch calls this once the tile store has its path, so
 * the engine can answer whether a regional provider covers a ground before a
 * satellite map has ever been opened. [`rewriteSatelliteUrls`] registers the same
 * composites again when it runs, which the store takes without change.
 */
export function registerSatelliteComposites(): void {
  for (const key of [SATELLITE_GLOBAL_SOURCE, SATELLITE_REGIONS_SOURCE]) {
    registerCompositeSource(key, satelliteProviders(key));
  }
}

// 3D terrain attribution
export const TERRAIN_ATTRIBUTION = MAP_SOURCE_CREDITS.terrain.shortCredit;

/**
 * Shared 3D terrain configuration - single source of truth for both
 * MapSurface (interactive detail) and TerrainSnapshotWebView (feed previews).
 * The sky and the hillshade colours belong to the base map, so they come from
 * its palette through `terrain3DPaint`.
 */
export { TERRAIN_UPSTREAM_TEMPLATE } from '@/features/maps/lib/terrainTemplate';

export const TERRAIN_3D_CONFIG = {
  source: {
    type: 'raster-dem' as const,
    tiles: [TERRAIN_UPSTREAM_TEMPLATE],
    encoding: 'terrarium' as const,
    tileSize: 256,
    maxzoom: 15,
  },
  defaultExaggeration: 1.5,
  /** The tilt a map eases to when terrain comes on, in degrees from straight down. */
  defaultPitch: 60,
  /**
   * Insert hillshade before the first transportation/building layer found.
   * In Liberty, 'building' is after all roads (layer ~85) - using it would
   * put hillshade ON TOP of roads. In Dark Matter, 'building' is before roads
   * (layer ~10). This list catches the correct insertion point in both styles.
   */
  hillshadeInsertBeforeCandidates: [
    'building',
    'aeroway_fill',
    'aeroway-area',
    'aeroway-runway',
    'tunnel_motorway_link_casing',
    'road_pier',
    'road_area_pattern',
    'road_motorway_casing',
    'highway_path',
  ],
} as const;

/**
 * Page script defining `hillshadeInsertIndex(layers, candidates)`: the index of
 * the first layer, in the style's own order, whose id is a candidate, or the
 * layer count when none is. Every 3D page walks the style's layers with it, so
 * the hillshade lands under the roads however the candidate list is ordered.
 */
export const HILLSHADE_INSERT_INDEX_SCRIPT = `
function hillshadeInsertIndex(layers, candidates) {
  var wanted = {};
  for (var ci = 0; ci < candidates.length; ci++) wanted[candidates[ci]] = true;
  for (var li = 0; li < layers.length; li++) {
    if (wanted[layers[li].id]) return li;
  }
  return layers.length;
}
`;

/**
 * The 3D terrain source, pointed at the tile store.
 *
 * A DEM miss is the one that shows: the page reports terrain unavailable and
 * drops the view to 2D, so the tiles belong in the Rust store, which is the
 * only tier that can be pre-seeded around a riding area and sized against the
 * one budget. Where Rust cannot be reached, the test bench, the source keeps
 * the upstream host.
 *
 * A function rather than a constant: building the page is what hands Rust the
 * upstream template.
 */
export function terrain3DSource() {
  const native = nativeTileUrls('terrain', TERRAIN_UPSTREAM_TEMPLATE);
  return {
    ...TERRAIN_3D_CONFIG.source,
    tiles: native ?? [TERRAIN_UPSTREAM_TEMPLATE],
  };
}
