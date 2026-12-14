import { zoneColour } from '@/theme';
import type { FfiSkyline } from 'veloqrs';

/**
 * One fill per skyline interval. Power and heart rate share the zone ladder,
 * so the basis does not change a step's colour.
 */
export function skylineColours(skyline: FfiSkyline, isDark: boolean): string[] {
  return skyline.intervals.map((interval) => zoneColour(interval.zone, isDark));
}
