import {
  mapPageBaseUrl,
  nativeCompositeTileUrls,
  nativeTileUrls,
} from '@/features/maps/lib/tileTransport';
import { NATURAL_EARTH_ORIGIN } from '@/features/maps/styles/liberty/sources';
import {
  SATELLITE_REGIONS_SOURCE,
  satelliteProviders,
  type CombinedSatelliteMapStyle,
} from '@/features/maps/styles/satelliteComposites';

/** Every provider serves JPEG, and the composite answers its tiles under that name. */
const SATELLITE_TILE_EXTENSION = 'jpg';

/**
 * Point every satellite raster at the tile store.
 *
 * Each source's upstream template goes to Rust once and the page asks the
 * store's own URLs, so the store answers a hit and fills a miss without the page
 * knowing which happened. Where Rust cannot be reached, which is the test
 * bench, a source keeps its upstream URL.
 */
export function rewriteSatelliteUrls(style: CombinedSatelliteMapStyle): CombinedSatelliteMapStyle {
  const rewritten: CombinedSatelliteMapStyle = JSON.parse(JSON.stringify(style));
  for (const [key, source] of Object.entries(rewritten.sources)) {
    const native = nativeCompositeTileUrls(key, satelliteProviders(key), SATELLITE_TILE_EXTENSION);
    if (native) {
      source.tiles = native;
    } else if (key === SATELLITE_REGIONS_SOURCE) {
      // Only the engine can choose a region's tiles, so without it the global
      // imagery is all there is to draw.
      delete rewritten.sources[key];
      rewritten.layers = rewritten.layers.filter(
        (layer) => !('source' in layer) || layer.source !== key
      );
    }
  }
  return rewritten;
}

/**
 * Point the light style's `ne2_shaded` ground raster at the tile store.
 *
 * The layer draws below zoom 6, where it is the whole visible ground, so left on
 * the network a map with no radio opens on nothing. Only sources pointing at the
 * OpenFreeMap Natural Earth path are touched, so a satellite raster keeps the
 * URL `rewriteSatelliteUrls` gave it.
 */
export function rewriteGroundRasterUrls<T extends object>(style: T): T {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rewritten: any = JSON.parse(JSON.stringify(style));
  for (const [key, source] of Object.entries(rewritten.sources ?? {}) as [
    string,
    Record<string, unknown>,
  ][]) {
    if (source.type !== 'raster' || !Array.isArray(source.tiles)) continue;
    const tiles = source.tiles as string[];
    if (!tiles.some((url) => url.startsWith(NATURAL_EARTH_ORIGIN))) continue;
    const native = nativeTileUrls(key, tiles[0]);
    if (native) source.tiles = native;
  }
  return rewritten;
}

/**
 * Point every vector source at the tile store.
 *
 * Rust is handed the TileJSON url itself rather than a tile template, because the origin serves tiles from a dated snapshot
 * segment only that document names and answers the unversioned path with an
 * empty body. Rust resolves it once and keeps what it resolved, so the page
 * never learns a tile path and states the extension instead.
 */
export function rewriteVectorUrls<T extends object>(style: T): T {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rewritten: any = JSON.parse(JSON.stringify(style));
  if (rewritten.sources) {
    for (const [key, source] of Object.entries(rewritten.sources) as [
      string,
      Record<string, unknown>,
    ][]) {
      // Any vector source named by a TileJSON url, not one hardcoded host. The
      // match used to be the literal openfreemap planet url, so a style on any
      // other vector host went through uncached with nothing saying so.
      //
      // Hand Rust the TileJSON, rather than a tile path built here. The origin
      // serves tiles from a dated snapshot segment the TileJSON names, and
      // answers the unversioned path with an empty body, so a template written
      // here draws nothing.
      if (
        source.type === 'vector' &&
        typeof source.url === 'string' &&
        source.url.startsWith('https://')
      ) {
        // `pbf` is stated rather than read off the template: a TileJSON url
        // names no file, and a vector tile is always protobuf.
        const native = nativeTileUrls(key, source.url, 'pbf');
        if (native) {
          source.tiles = native;
          delete source.url;
          // The TileJSON carried it, and the store hands none to MapLibre.
          source.maxzoom = 14;
        }
      }
    }
  }
  return rewritten;
}

/**
 * Point the sprite and the glyphs at the app bundle.
 *
 * The platform interceptor answers `veloq-asset/<path>` on the page's own
 * origin out of the app bundle, and answers 404 for a path the app does not
 * carry. Only pages loaded on `mapPageBaseUrl()` may be rewritten.
 */
export function rewriteBundledAssets<T extends object>(style: T): T {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rewritten: any = JSON.parse(JSON.stringify(style));
  const assets = `${mapPageBaseUrl()}veloq-asset/`;
  if (typeof rewritten.sprite === 'string') {
    rewritten.sprite = rewritten.sprite.replace(/^https:\/\/tiles\.openfreemap\.org\//, assets);
  }
  if (typeof rewritten.glyphs === 'string') {
    rewritten.glyphs = rewritten.glyphs.replace(/^https:\/\/tiles\.openfreemap\.org\//, assets);
  }
  return rewritten;
}
