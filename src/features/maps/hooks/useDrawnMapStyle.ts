import { useCallback, useMemo } from 'react';
import { useTheme } from '@/shared/app';
import { useIsOnline } from '@/shared/app/NetworkContext';
import {
  getNextStyle,
  type MapStyleChoice,
  type MapStyleType,
} from '@/features/maps/components/mapStyles';
import { drawnMapStyle } from '@/features/maps/lib/drawnMapStyle';
import { useMapPreferences } from '@/features/settings/light';

/**
 * The style a map surface draws for the style the athlete chose. Satellite
 * imagery is never kept on the device, so offline it is the theme's vector
 * basemap; the chosen style is not written back. `imagerySharp` is whether imagery
 * is sharp over what the surface shows, and smart draws satellite only when it is.
 */
export function useDrawnMapStyle(chosen: MapStyleChoice, imagerySharp?: boolean): MapStyleType {
  const { isDark } = useTheme();
  const isOnline = useIsOnline();
  const { smartFallback } = useMapPreferences().preferences;
  return useMemo(
    () => drawnMapStyle(chosen, { isOnline, imagerySharp, isDark, fallback: smartFallback }),
    [chosen, isOnline, imagerySharp, isDark, smartFallback]
  );
}

/**
 * The drawn style and the style toggle every map carries. The toggle steps on
 * from the style drawn, so a tap always changes the basemap on screen, and it
 * skips satellite while satellite cannot be drawn. `next` is the style a tap
 * draws, so a toggle's glyph takes it through `getStyleIcon`. Where the choice
 * is kept, and for how long, stays with the caller.
 */
export function useMapStyleToggle(
  chosen: MapStyleChoice,
  choose: (next: MapStyleType) => void,
  imagerySharp?: boolean
): {
  drawn: MapStyleType;
  next: MapStyleType;
  cycle: () => void;
  /** Sets a named style, for a menu that lists them. */
  select: (style: MapStyleType) => void;
  satelliteAvailable: boolean;
} {
  const drawn = useDrawnMapStyle(chosen, imagerySharp);
  const isOnline = useIsOnline();
  const next = useMemo(() => getNextStyle(drawn, { satellite: isOnline }), [drawn, isOnline]);
  const cycle = useCallback(() => choose(next), [choose, next]);
  return { drawn, next, cycle, select: choose, satelliteAvailable: isOnline };
}
