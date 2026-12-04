/**
 * Degrees a bearing or pitch may sit from rest and still count as rest. Half a degree is less
 * than the compass needle can show, so a map this close to north reads as north.
 */
const REST_TOLERANCE_DEG = 0.5;

/**
 * Whether a map camera faces north and lies flat. The compass shows only while it does not:
 * at rest a reset has nothing to do. The bearing is measured from north whichever way it wraps,
 * so 359.6 and -0.4 are both at rest.
 */
export function isNorthUpFlat(bearing: number, pitch: number): boolean {
  const fromNorth = ((((bearing + 180) % 360) + 360) % 360) - 180;
  return Math.abs(fromNorth) < REST_TOLERANCE_DEG && Math.abs(pitch) < REST_TOLERANCE_DEG;
}
