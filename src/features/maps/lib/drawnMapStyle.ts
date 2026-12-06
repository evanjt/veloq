import type {
  MapStyleChoice,
  MapStyleType,
  SmartFallback,
} from '@/features/maps/components/mapStyles';

export interface DrawnStyleState {
  isOnline: boolean;
  /** Whether imagery is sharp over what the surface shows; unknown counts as not sharp. */
  imagerySharp?: boolean | undefined;
  isDark: boolean;
  fallback: SmartFallback;
}

/** The vector basemap that stands in where imagery is not drawn. */
function fallbackBasemap(fallback: SmartFallback, isDark: boolean): MapStyleType {
  if (fallback === 'theme') return isDark ? 'dark' : 'light';
  return fallback;
}

/**
 * Which style a surface actually draws, given what the athlete chose.
 *
 * Satellite imagery is never kept on the device, so with the radio off the
 * satellite style has nothing to draw and the map is a grey grid; the theme's
 * vector basemap stands in. Smart draws imagery only online over ground where it
 * is sharp, and the fallback basemap everywhere else. The choice is untouched:
 * this is read at render, not written back, so the imagery returns the moment
 * the connection does.
 */
export function drawnMapStyle(chosen: MapStyleChoice, state: DrawnStyleState): MapStyleType {
  const { isOnline, imagerySharp, isDark, fallback } = state;
  if (chosen === 'smart') {
    return isOnline && imagerySharp === true ? 'satellite' : fallbackBasemap(fallback, isDark);
  }
  if (chosen === 'satellite' && !isOnline) return isDark ? 'dark' : 'light';
  return chosen;
}
