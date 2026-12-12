import type { CompositeProvider } from '@/features/maps/lib/tileTransport';
import {
  SATELLITE_SOURCES,
  SATELLITE_TILE_SIZE,
  type SatelliteSourceId,
} from '@/features/maps/styles/satelliteSources';

// The map zoom from which each regional imagery provider is worth requesting. Where each
// provider's imagery lies is the engine's, which answers every tile from the providers that hold it.
const REGION_MIN_ZOOM = {
  france: 8,
  usa: 10,
  spain: 8,
  austria: 8,
  netherlands: 8,
  czechia: 8,
  poland: 8,
  luxembourg: 8,
  estonia: 8,
  wallonia: 8,
  slovenia: 8,
  berlin: 10,
  bremen: 10,
  'baden-wuerttemberg': 10,
  bavaria: 10,
  brandenburg: 10,
  hesse: 10,
  'lower-saxony': 10,
  'north-rhine-westphalia': 10,
  'rhineland-palatinate': 10,
  'saxony-anhalt': 10,
  saxony: 10,
  'schleswig-holstein': 10,
  thuringia: 10,
} as const;

// The combined satellite MapLibre style: two composite raster sources.
export interface CombinedSatelliteMapStyle {
  version: 8;
  glyphs?: string;
  sources: Record<
    string,
    {
      type: 'raster';
      tiles: string[];
      tileSize: number;
      minzoom?: number;
      maxzoom: number;
    }
  >;
  layers: (
    | {
        id: string;
        type: 'raster';
        source: string;
        minzoom: number;
        maxzoom: number;
      }
    | {
        id: string;
        type: 'background';
        paint: { 'background-color': string };
      }
  )[];
}

/** The source name of a regional provider in the engine's tile store. */
function providerName(id: SatelliteSourceId): string {
  return `satellite-${id}`;
}

/**
 * The regional providers, topmost first: where two cover the same ground the
 * first listed draws. Each draws from its own map zoom, which is when its
 * imagery is worth the request. The global provider sits under all of them.
 */
export const REGIONAL_STACK: { id: SatelliteSourceId; minZoom: number }[] = [
  { id: 'swisstopo', minZoom: 8 },
  { id: 'berlin', minZoom: REGION_MIN_ZOOM['berlin'] },
  { id: 'bremen', minZoom: REGION_MIN_ZOOM['bremen'] },
  { id: 'baden-wuerttemberg', minZoom: REGION_MIN_ZOOM['baden-wuerttemberg'] },
  { id: 'bavaria', minZoom: REGION_MIN_ZOOM['bavaria'] },
  { id: 'brandenburg', minZoom: REGION_MIN_ZOOM['brandenburg'] },
  { id: 'hesse', minZoom: REGION_MIN_ZOOM['hesse'] },
  { id: 'lower-saxony', minZoom: REGION_MIN_ZOOM['lower-saxony'] },
  { id: 'north-rhine-westphalia', minZoom: REGION_MIN_ZOOM['north-rhine-westphalia'] },
  { id: 'rhineland-palatinate', minZoom: REGION_MIN_ZOOM['rhineland-palatinate'] },
  { id: 'saxony-anhalt', minZoom: REGION_MIN_ZOOM['saxony-anhalt'] },
  { id: 'saxony', minZoom: REGION_MIN_ZOOM['saxony'] },
  { id: 'schleswig-holstein', minZoom: REGION_MIN_ZOOM['schleswig-holstein'] },
  { id: 'thuringia', minZoom: REGION_MIN_ZOOM['thuringia'] },
  { id: 'luxembourg', minZoom: REGION_MIN_ZOOM.luxembourg },
  { id: 'slovenia', minZoom: REGION_MIN_ZOOM.slovenia },
  { id: 'austria', minZoom: REGION_MIN_ZOOM.austria },
  { id: 'netherlands', minZoom: REGION_MIN_ZOOM.netherlands },
  { id: 'wallonia', minZoom: REGION_MIN_ZOOM.wallonia },
  { id: 'czechia', minZoom: REGION_MIN_ZOOM.czechia },
  { id: 'naip', minZoom: REGION_MIN_ZOOM.usa },
  { id: 'ign', minZoom: REGION_MIN_ZOOM.france },
  { id: 'poland', minZoom: REGION_MIN_ZOOM.poland },
  { id: 'spain', minZoom: REGION_MIN_ZOOM.spain },
  { id: 'estonia', minZoom: REGION_MIN_ZOOM.estonia },
];

/**
 * The source that draws the whole range. Rust answers each of its tiles from
 * the topmost regional provider that holds it, and from the global imagery
 * where none does. Its `maxzoom` is the global imagery's, which MapLibre
 * stretches past that.
 */
export const SATELLITE_GLOBAL_SOURCE = 'satellite-global';

/**
 * The source that draws deeper than the global imagery goes. Rust answers each
 * of its tiles from the regional providers alone, and a tile no region holds is
 * a 404 the layer beneath covers.
 */
export const SATELLITE_REGIONS_SOURCE = 'satellite-regions';

/** MapLibre asks for tile zoom = map zoom + this, for the declared tile size. */
const TILE_ZOOM_OFFSET = Math.log2(512 / SATELLITE_TILE_SIZE);

/** The deepest tile zoom the global imagery serves. */
export const GLOBAL_MAXZOOM = SATELLITE_SOURCES.eox.maxzoom;

/** The first tile zoom only the regional providers can draw. */
export const REGIONS_MINZOOM = GLOBAL_MAXZOOM + 1;

/** The map zoom at which MapLibre first asks the regions source for a tile. */
export const REGIONS_LAYER_MINZOOM = REGIONS_MINZOOM - TILE_ZOOM_OFFSET;

function regionalProvider(id: SatelliteSourceId, minZoom: number): CompositeProvider {
  const source = SATELLITE_SOURCES[id];
  const [template] = source.tiles;
  if (!template) throw new Error(`Satellite source ${id} names no tile template`);
  return {
    source: providerName(id),
    template,
    minZoom,
    maxZoom: source.maxzoom,
    boxes: source.boxes ?? (source.bounds ? [source.bounds] : []),
    blankTiles: source.blankTiles ?? [],
  };
}

/** What a composite source of the satellite style answers from, in priority order. */
export function satelliteProviders(name: string): CompositeProvider[] {
  if (name === SATELLITE_REGIONS_SOURCE) {
    return REGIONAL_STACK.map(({ id, minZoom }) =>
      regionalProvider(id, Math.max(minZoom + TILE_ZOOM_OFFSET, REGIONS_MINZOOM))
    );
  }
  if (name === SATELLITE_GLOBAL_SOURCE) {
    return [
      ...REGIONAL_STACK.map(({ id, minZoom }) => regionalProvider(id, minZoom + TILE_ZOOM_OFFSET)),
      { ...regionalProvider('eox', 0), boxes: [] },
    ];
  }
  return [];
}
