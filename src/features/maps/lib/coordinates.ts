/**
 * Coordinate normalisation for the map surfaces.
 *
 * Callers hold geometry in four different shapes. GeoJSON and MapLibre both
 * want `[lng, lat]`, so every surface converts at its edge through one of these
 * readers. Non-finite points are dropped rather than passed on, because a NaN
 * reaching the renderer produces an empty or broken layer with no error.
 */

import {
  extentOf,
  mapLibreBoundsOf,
  type LatLng,
  type LatLngShort,
  type MapLibreBounds,
} from '@/shared/geo/polyline';

/** GeoJSON order: longitude first. The single internal convention. */
export type LngLat = [number, number];

/** The map's bounds type, the one `shared/geo` owns: `sw` and `ne` as `[lng, lat]`. */
export type LngLatBounds = MapLibreBounds;

function isFinitePair(lng: number, lat: number): boolean {
  return Number.isFinite(lng) && Number.isFinite(lat);
}

/** The `[0, 0]` the recording store pads a sample with when it has no fix. */
function isUnpositioned(lng: number, lat: number): boolean {
  return lng === 0 && lat === 0;
}

/**
 * The kept points whose source index lies in `[from, to]`. Trim handles are in
 * source index space, which dropped placeholders make differ from point space.
 */
export function pointsBetweenSourceIndices(
  growth: Pick<GrowingLngLat, 'points' | 'indices'>,
  from: number,
  to: number
): LngLat[] {
  const firstAtOrAfter = (x: number): number => {
    let lo = 0;
    let hi = growth.indices.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const at = growth.indices[mid];
      if (at !== undefined && at < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return growth.points.slice(firstAtOrAfter(from), firstAtOrAfter(to + 1));
}

/** Pass through `[lng, lat]` tuples, dropping non-finite entries. */
export function lngLatFromTuples(points: readonly (readonly [number, number])[]): LngLat[] {
  const out: LngLat[] = [];
  for (const [lng, lat] of points) {
    if (isFinitePair(lng, lat)) out.push([lng, lat]);
  }
  return out;
}

/** A `[lat, lng]` track flipped as it grows, for a line that gains a point per fix. */
interface GrowingLngLat {
  source: readonly (readonly [number, number])[] | null;
  seen: number;
  points: LngLat[];
  /** The source index each kept point came from, ascending. */
  indices: number[];
}

export function emptyGrowingLngLat(): GrowingLngLat {
  return { source: null, seen: 0, points: [], indices: [] };
}

/**
 * Flip the first `length` points of `source`, touching only the ones not seen
 * before. The points array is kept and appended to, so its identity says which
 * track it is, not which fix. A shorter length or another source starts again.
 */
export function growLngLat(
  growth: GrowingLngLat,
  source: readonly (readonly [number, number])[],
  length: number
): LngLat[] {
  if (growth.source !== source || length < growth.seen) {
    growth.source = source;
    growth.seen = 0;
    growth.points = [];
    growth.indices = [];
  }
  const end = Math.min(length, source.length);
  for (let i = growth.seen; i < end; i++) {
    const pair = source[i];
    if (pair === undefined) continue;
    const [lat, lng] = pair;
    if (isFinitePair(lng, lat) && !isUnpositioned(lng, lat)) {
      growth.points.push([lng, lat]);
      growth.indices.push(i);
    }
  }
  growth.seen = Math.max(growth.seen, end);
  return growth.points;
}

/** Read `{ lat, lng }` objects. */
export function lngLatFromShort(points: readonly LatLngShort[]): LngLat[] {
  const out: LngLat[] = [];
  for (const point of points) {
    if (point && isFinitePair(point.lng, point.lat)) {
      out.push([point.lng, point.lat]);
    }
  }
  return out;
}

/** Single `{ lat, lng }` point, or null when it is not drawable. */
export function lngLatFromShortPoint(point: LatLngShort | null | undefined): LngLat | null {
  if (!point || !isFinitePair(point.lng, point.lat)) return null;
  return [point.lng, point.lat];
}

/** Single `{ latitude, longitude }` point, or null when it is not drawable. */
export function lngLatFromLatLngPoint(point: LatLng | null | undefined): LngLat | null {
  if (!point || !isFinitePair(point.longitude, point.latitude)) return null;
  return [point.longitude, point.latitude];
}

/**
 * Bounding box of a normalised coordinate list, with optional fractional
 * padding. Points that are not finite are skipped; returns null when none remain.
 */
export function boundsOfLngLat(points: readonly LngLat[], padding = 0): LngLatBounds | null {
  const extent = extentOf(
    points,
    (point) => point[0],
    (point) => point[1]
  );
  return extent ? mapLibreBoundsOf(extent, padding) : null;
}

/**
 * The `[lng, lat]` points of a `{ latitude, longitude }` list, with a point
 * holding a non-finite value dropped.
 */
export function lngLatFromLatLng(points: readonly LatLng[]): LngLat[] {
  const out: LngLat[] = [];
  for (const point of points) {
    const at = lngLatFromLatLngPoint(point);
    if (at) out.push(at);
  }
  return out;
}

/**
 * The `[lng, lat]` points of a decoded flat buffer read as `[lat, lng]` pairs,
 * with a pair holding a non-finite value dropped: a NaN or an Infinity in a
 * LineString crashes the iOS renderer. A trailing value with no partner is
 * ignored.
 */
export function lngLatFromFlat(flat: ArrayLike<number>): LngLat[] {
  const out: LngLat[] = [];
  for (let at = 0; at + 1 < flat.length; at += 2) {
    const lat = flat[at];
    const lng = flat[at + 1];
    if (lat === undefined || lng === undefined) continue;
    if (isFinitePair(lng, lat)) out.push([lng, lat]);
  }
  return out;
}

/** GeoJSON LineString feature, or null when there are fewer than two points. */
export function lineFeature(
  coordinates: readonly LngLat[],
  properties: Record<string, unknown> = {}
): GeoJSON.Feature<GeoJSON.LineString> | null {
  if (coordinates.length < 2) return null;
  return {
    type: 'Feature',
    properties,
    geometry: { type: 'LineString', coordinates: coordinates as LngLat[] },
  };
}

/** GeoJSON Point feature. */
export function pointFeature(
  coordinate: LngLat,
  properties: Record<string, unknown> = {}
): GeoJSON.Feature<GeoJSON.Point> {
  return {
    type: 'Feature',
    properties,
    geometry: { type: 'Point', coordinates: coordinate },
  };
}

/** Wrap features into a FeatureCollection, skipping nulls. */
export function featureCollection(
  features: readonly (GeoJSON.Feature | null)[]
): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: features.filter((feature): feature is GeoJSON.Feature => feature !== null),
  };
}

/** Empty collection shared by every surface so idle sources stay cheap. */
export const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};
