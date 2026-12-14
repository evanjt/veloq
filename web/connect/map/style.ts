// The page's basemap styles. They are the app's own, taken from the module the
// app resolves them through and left on their upstream host, which is what a
// browser reaches. The tones come from the app's palette, so the page draws the
// base the phone draws.

import { EOX_S2CLOUDLESS_TEMPLATE } from '@/features/maps/lib/eoxTemplate';
import { upstreamStyle } from '@/features/maps/lib/htmlBuilders/upstreamStyle';
import { terrainSky } from '@/features/maps/lib/terrain3DPaint';
import { TERRAIN_UPSTREAM_TEMPLATE } from '@/features/maps/lib/terrainTemplate';

import { mapPalette } from '../theme';
import { pageGround, type PageBase } from './base';

export {
  baseForScheme,
  pageAttribution,
  pageGround,
  pagePalette,
  toneOf,
  type PageBase,
  type SchemeBase,
} from './base';

/** The tilt terrain eases the camera to, in degrees from straight down, as the phone's. */
export const TERRAIN_PITCH = 60;

/** How much the relief is stretched, as the phone's. */
export const TERRAIN_EXAGGERATION = 1.5;

/** Tile size and deepest tile zoom of the global imagery, as the phone's composite declares them. */
const IMAGERY_TILE_SIZE = 128;
const IMAGERY_MAXZOOM = 14;

/** The elevation tiles, as the phone's terrain source declares them. */
const ELEVATION_SOURCE = {
  type: 'raster-dem',
  tiles: [TERRAIN_UPSTREAM_TEMPLATE],
  encoding: 'terrarium',
  tileSize: 256,
  maxzoom: 15,
} as const;

/** The sources, background and glyphs of the satellite base: the global imagery on a dark ground. */
function satelliteStyle(): object {
  return {
    version: 8,
    glyphs: (upstreamStyle('dark') as { glyphs: string }).glyphs,
    sources: {
      'satellite-global': {
        type: 'raster',
        tiles: [EOX_S2CLOUDLESS_TEMPLATE],
        tileSize: IMAGERY_TILE_SIZE,
        maxzoom: IMAGERY_MAXZOOM,
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': pageGround('satellite') },
      },
      { id: 'satellite-layer-global', type: 'raster', source: 'satellite-global' },
    ],
  };
}

/**
 * The style MapLibre is given for a base: the vector bases' sources, sprite and
 * glyphs on the basemap host, the satellite base's imagery on the imagery host.
 * With terrain, the elevation source, the base's sky and the relief on the
 * ground are part of it, so a swap puts them back as it loads.
 */
export function pageStyle(base: PageBase, terrain = false): object {
  const style = base === 'satellite' ? satelliteStyle() : upstreamStyle(base);
  if (!terrain) return style;
  const { sources, layers, ...rest } = style as {
    sources: Record<string, unknown>;
    layers: object[];
  };
  return {
    ...rest,
    sources: { ...sources, terrain: ELEVATION_SOURCE },
    layers,
    terrain: { source: 'terrain', exaggeration: TERRAIN_EXAGGERATION },
    sky: terrainSky(mapPalette(base)),
  };
}
