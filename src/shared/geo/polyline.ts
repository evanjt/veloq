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
 * Detect coordinate tuple format ([lat, lng] or [lng, lat]).
 *
 * Auto-detects format by checking if values fall within valid latitude range (-90 to 90).
 * Longitude can be between -180 and 180, so values outside latitude range must be longitude.
 *
 * ```ts
 * detectCoordinateFormat([[40.7, -74.0]]);  // 'latLng'
 * detectCoordinateFormat([[-74.0, 40.7]]);  // 'lngLat' (first value > 90)
 * ```
 */
export function detectCoordinateFormat(tuples: [number, number][]): 'latLng' | 'lngLat' {
  // Check first few valid coordinates
  for (const [first, second] of tuples.slice(0, 10)) {
    if (first == null || second == null || isNaN(first) || isNaN(second)) continue;

    // If first value is outside latitude range (-90 to 90), it must be longitude
    if (first > 90 || first < -90) {
      return 'lngLat';
    }
    // If second value is outside latitude range, format is [lat, lng]
    if (second > 90 || second < -90) {
      return 'latLng';
    }
  }

  // Default to [lat, lng] if we can't determine (both values in valid lat range)
  return 'latLng';
}

/** A pair the map can place: both finite and inside the globe's ranges. */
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

/**
 * Convert coordinate tuples to LatLng objects with auto-format detection.
 *
 * Automatically detects [lat, lng] vs [lng, lat] format and converts
 * to LatLng objects. Preserves index alignment with stream data (no filtering).
 *
 * ```ts
 * convertLatLngTuples([[40.7, -74.0], [34.0, -118.0]]);
 * // [{latitude: 40.7, longitude: -74.0}, {latitude: 34.0, longitude: -118.0}]
 * ```
 */
export function convertLatLngTuples(tuples: [number, number][]): LatLng[] {
  if (tuples.length === 0) return [];

  // Auto-detect coordinate format
  const format = detectCoordinateFormat(tuples);

  // Map directly without filtering to preserve index alignment with stream data
  // Invalid coordinates are handled in the map view when displaying markers
  return tuples.map((coord) => {
    const [first, second] = coord;

    // Assign lat/lng based on detected format
    const lat = format === 'latLng' ? first : second;
    const lng = format === 'latLng' ? second : first;

    if (isPlaceable(lat, lng)) {
      return { latitude: lat, longitude: lng };
    }
    // Return a sentinel value for invalid coordinates (will be filtered when used)
    return { latitude: NaN, longitude: NaN };
  });
}

/**
 * Convert bounds from API format to consistent { minLat, maxLat, minLng, maxLng }.
 * Auto-detects if bounds are in [[lat, lng], [lat, lng]] or [[lng, lat], [lng, lat]] format.
 */
export function normaliseBounds(bounds: [[number, number], [number, number]]): {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
} {
  const [[a, b], [c, d]] = bounds;

  // Detect format by checking which values are outside latitude range (-90 to 90)
  // Latitude must be in [-90, 90], longitude can be in [-180, 180]
  const firstOutsideLatRange = a > 90 || a < -90 || c > 90 || c < -90;
  const secondOutsideLatRange = b > 90 || b < -90 || d > 90 || d < -90;

  let lat1: number, lng1: number, lat2: number, lng2: number;

  if (firstOutsideLatRange && !secondOutsideLatRange) {
    // First values are longitudes (outside lat range), second are latitudes
    // Format is [[lng, lat], [lng, lat]]
    lng1 = a;
    lat1 = b;
    lng2 = c;
    lat2 = d;
  } else if (!firstOutsideLatRange && secondOutsideLatRange) {
    // First values are latitudes (in range), second are longitudes (outside range)
    // Format is [[lat, lng], [lat, lng]]
    lat1 = a;
    lng1 = b;
    lat2 = c;
    lng2 = d;
  } else if (firstOutsideLatRange && secondOutsideLatRange) {
    // Both outside lat range - unusual, but treat as [lng, lat]
    // (both could be longitudes if bounds span 0,0)
    lng1 = a;
    lat1 = b;
    lng2 = c;
    lat2 = d;
  } else {
    // All values within lat range - ambiguous, default to [lat, lng]
    lat1 = a;
    lng1 = b;
    lat2 = c;
    lng2 = d;
  }

  return {
    minLat: Math.min(lat1, lat2),
    maxLat: Math.max(lat1, lat2),
    minLng: Math.min(lng1, lng2),
    maxLng: Math.max(lng1, lng2),
  };
}

/**
 * Get center point from bounds as [longitude, latitude] for MapLibre.
 */
export function getBoundsCenter(bounds: [[number, number], [number, number]]): [number, number] {
  const { minLat, maxLat, minLng, maxLng } = normaliseBounds(bounds);
  return [
    (minLng + maxLng) / 2, // longitude
    (minLat + maxLat) / 2, // latitude
  ];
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
