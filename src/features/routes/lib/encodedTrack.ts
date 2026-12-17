import { decodeCoords } from 'veloqrs';
import { shortCoordsFromNative } from '@/shared/ffi/shortPoints';
import type { LatLngShort } from '@/shared/geo/distance';

/** The points of an encoded polyline, for a screen that draws one outside the routes feature. */
export function shortPointsOfEncoded(encodedPolyline: ArrayBuffer): LatLngShort[] {
  return shortCoordsFromNative(decodeCoords(encodedPolyline));
}
