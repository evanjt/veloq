/**
 * Coordinate utilities
 *
 * Provides coordinate format detection and conversion, and bounding box calculation.
 */

import type { LatLng } from 'veloqrs';

import type { LatLngShort } from '@/shared/geo/distance';

/**
 * Geographic coordinate with latitude and longitude.
 *
 * The decoder's, re-exported rather than restated: it is the only declaration
 * carrying elevation, and a coordinate list reaches TypeScript through it.
 */
export type { LatLng };

/**
 * Calculate bounding box for a set of coordinates.
 *
 * Returns the minimum and maximum latitude/longitude values that encompass
 * all provided coordinates. Skips any coordinate that is not finite.
 *
 * ```ts
 * const bounds = getBounds([
 *   {lat: 40.7128, lng: -74.0060},
 *   {lat: 34.0522, lng: -118.2437}
 * ]);
 * // {minLat: 34.0522, maxLat: 40.7128, minLng: -118.2437, maxLng: -74.0060}
 * ```
 */
export function getBounds(coordinates: LatLng[]): LatLngExtent | null {
  return extentOf(
    coordinates,
    (c) => c.longitude,
    (c) => c.latitude
  );
}

/** Smallest box holding a set of points, as latitude and longitude limits. */
export interface LatLngExtent {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/**
 * The one min and max loop the bounds builders share. A point whose longitude or
 * latitude is not finite is skipped. Returns null when no point is finite.
 */
export function extentOf<T>(
  points: readonly T[],
  lngOf: (point: T) => number,
  latOf: (point: T) => number
): LatLngExtent | null {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  for (const point of points) {
    const lng = lngOf(point);
    const lat = latOf(point);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
  }

  if (!Number.isFinite(minLat)) return null;
  return { minLat, maxLat, minLng, maxLng };
}

/**
 * A pair the map can place: both finite and inside the globe's ranges. The
 * engine's `GpsPoint::is_valid` applies the same rule to what it stores, and
 * both sides are pinned to one boundary table in their tests.
 */
function isPlaceable(lat: number, lng: number): boolean {
  return (
    lat != null &&
    lng != null &&
    !isNaN(lat) &&
    !isNaN(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * The points of a track the map can place, in their order. A position in this
 * list is the position of the same point in the stored track, which holds only
 * the points the engine accepts, so an index taken from this list is a stored
 * track index.
 */
export function placeablePoints(points: readonly LatLng[]): LatLng[] {
  return points.filter((c) => isPlaceable(c.latitude, c.longitude));
}

/**
 * The points of a flat `[lat, lng, lat, lng, ...]` track, as the engine
 * decoder writes it.
 *
 * Each slot is read once and the order is the decoder's, so there is nothing
 * to detect. A pair the map cannot place keeps its index as a NaN point, which
 * holds the track aligned with the series sampled beside it.
 */
export function latLngsFromFlat(flat: ArrayLike<number>): LatLng[] {
  const count = Math.floor(flat.length / 2);
  const points: LatLng[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const lat = flat[i * 2];
    const lng = flat[i * 2 + 1];
    points[i] =
      lat !== undefined && lng !== undefined && isPlaceable(lat, lng)
        ? { latitude: lat, longitude: lng }
        : { latitude: NaN, longitude: NaN };
  }
  return points;
}

/**
 * A decoded preview line as the card draws it: the points the map can place,
 * and the elevation of each of them.
 *
 * A placed point without an elevation keeps its slot as NaN, so every later
 * elevation stays on its own coordinate and the camera skips the gap. A line
 * where no placed point has an elevation carries no altitude.
 */
export function previewLineOf(points: readonly LatLng[]): {
  coordinates: LatLng[];
  altitude: number[] | undefined;
} {
  const coordinates = points.filter((p) => !isNaN(p.latitude) && !isNaN(p.longitude));
  const altitude = coordinates.map((p) => p.elevation ?? NaN);
  return { coordinates, altitude: altitude.some((v) => !isNaN(v)) ? altitude : undefined };
}

/**
 * The preview line of a flat `[lat, lng, ...]` track and the altitude series
 * sampled beside it. A pair the map cannot place is dropped together with its
 * elevation, so the rest stay aligned.
 */
export function previewLineFromStreams(
  latlng: ArrayLike<number>,
  altitude: ArrayLike<number> | undefined
): { coordinates: LatLng[]; altitude: number[] | undefined } {
  const points = latLngsFromFlat(latlng);
  if (!altitude || altitude.length === 0) return previewLineOf(points);
  return previewLineOf(
    points.map((p, i) => {
      const elevation = altitude[i];
      return elevation !== undefined && isFinite(elevation) ? { ...p, elevation } : p;
    })
  );
}

export type { LatLngShort };

/**
 * MapLibre bounds format with northeast and southwest corners. Also the one bounds
 * type the map surfaces use, as `LngLatBounds` in `features/maps`.
 */
export interface MapLibreBounds {
  ne: [number, number]; // [lng, lat]
  sw: [number, number]; // [lng, lat]
}

/**
 * MapLibre corners of an extent, grown on each side by `padding` times its size
 * (0.1 = 10%). A padding of zero or less leaves the extent as it is.
 */
export function mapLibreBoundsOf(extent: LatLngExtent, padding = 0): MapLibreBounds {
  const grow = Math.max(padding, 0);
  const latPad = (extent.maxLat - extent.minLat) * grow;
  const lngPad = (extent.maxLng - extent.minLng) * grow;
  return {
    ne: [extent.maxLng + lngPad, extent.maxLat + latPad],
    sw: [extent.minLng - lngPad, extent.minLat - latPad],
  };
}

/**
 * Calculate bounds from points with {lat, lng} format.
 * Returns MapLibre-compatible bounds with optional padding (0.1 = 10% on each side),
 * or null if no point is valid.
 */
export function getBoundsFromPoints(points: LatLngShort[], padding = 0): MapLibreBounds | null {
  const extent = extentOf(
    points,
    (p) => p.lng,
    (p) => p.lat
  );
  return extent ? mapLibreBoundsOf(extent, padding) : null;
}

/**
 * Calculate bounds from LatLng coordinates and return MapLibre format.
 * Wrapper around getBounds that converts output format.
 */
export function getMapLibreBounds(coordinates: LatLng[], padding = 0): MapLibreBounds | null {
  const extent = getBounds(coordinates);
  return extent ? mapLibreBoundsOf(extent, padding) : null;
}
