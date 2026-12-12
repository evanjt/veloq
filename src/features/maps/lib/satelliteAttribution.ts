import { CREDIT_SEPARATOR } from '@/features/maps/lib/mapSourceCredits';
import type { LngLatBounds } from '@/features/maps/lib/coordinates';
import {
  SATELLITE_SOURCES,
  type Bbox,
  type SatelliteSource,
  type SatelliteSourceId,
} from '@/features/maps/styles/satelliteSources';
import { REGIONAL_STACK } from '@/features/maps/styles/satelliteComposites';

function boundsContain(bounds: Bbox | undefined, lng: number, lat: number): boolean {
  if (!bounds) return false;
  const [west, south, east, north] = bounds;
  return lng >= west && lng <= east && lat >= south && lat <= north;
}

/**
 * Whether a source draws at all at this point, by the same boxes MapLibre
 * fetches through. A source with no box anywhere is global, which is EOX.
 */
function sourceCovers(source: SatelliteSource, lng: number, lat: number): boolean {
  if (source.boxes) return source.boxes.some((b) => boundsContain(b, lng, lat));
  return boundsContain(source.bounds, lng, lat);
}

/** The satellite raster stack, top down, with the global imagery at the bottom. */
function satelliteLayerStack(): { id: SatelliteSourceId; minzoom: number }[] {
  return [
    ...REGIONAL_STACK.map(({ id, minZoom }) => ({ id, minzoom: minZoom })),
    { id: 'eox', minzoom: 0 },
  ];
}

/** The source drawn at one point on this zoom: the topmost that covers it. */
function visibleSourceAt(lng: number, lat: number, zoom: number): SatelliteSourceId {
  for (const { id, minzoom } of satelliteLayerStack()) {
    if (zoom < minzoom) continue;
    const source = SATELLITE_SOURCES[id];
    // No box anywhere means global coverage, which is EOX and the end of the
    // stack.
    if ((source.bounds || source.boxes) && !sourceCovers(source, lng, lat)) continue;
    return id;
  }
  return 'eox';
}

/**
 * Get combined attribution for all satellite sources visible in the current viewport.
 * Uses precise polygon boundaries for accurate attribution.
 *
 * The credit for the satellite imagery drawn at (lat, lng) on this zoom, or
 * across a viewport when its bounds are given.
 *
 * Every regional raster is opaque and they are stacked in one fixed order, so
 * at any one point exactly one of them is visible: the topmost whose bounds
 * contain the point and whose layer `minzoom` is met. EOX sits under all of
 * them and is credited only where nothing covers it.
 *
 * A viewport is sampled at its corners, edge midpoints and centre, and every
 * source visible at any of them is credited once, in stack order, so a view
 * across a region border names each source it draws. Sources are credited from
 * samples, so a source covering only a sliver between samples can go unnamed.
 */
export function getCombinedSatelliteAttribution(
  lat: number,
  lng: number,
  zoom: number,
  bounds?: LngLatBounds
): string {
  const visible = new Set<SatelliteSourceId>([visibleSourceAt(lng, lat, zoom)]);
  if (bounds) {
    const [west, south] = bounds.sw;
    const [east, north] = bounds.ne;
    const lngs = [west, (west + east) / 2, east];
    const lats = [south, (south + north) / 2, north];
    for (const x of lngs) for (const y of lats) visible.add(visibleSourceAt(x, y, zoom));
  }
  // EOX has no layer minzoom, so it is not in the stack and sits under it.
  const ordered = [...new Set(satelliteLayerStack().map(({ id }) => id))];
  if (!ordered.includes('eox')) ordered.push('eox');
  return ordered
    .filter((id) => visible.has(id))
    .map((id) => SATELLITE_SOURCES[id].attribution)
    .join(CREDIT_SEPARATOR);
}
