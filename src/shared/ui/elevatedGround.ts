/**
 * The ground and edge of a surface that floats over the page without being a
 * card: a control disc, a pill, a bar, a sheet, a menu. A card that floats is
 * `Card` with `variant="floating"`; everything else that draws an elevation
 * role reads it here, so the roles are named in one file.
 */

import type { ViewStyle } from 'react-native';

import { raised, themePalette } from '@/theme';

type ElevationRole = Parameters<typeof raised>[0];

/** The raised ground at `role`, or at `ground` when the surface sits on another colour. */
export function elevatedGround(role: ElevationRole, isDark: boolean, ground?: string): ViewStyle {
  return {
    backgroundColor: ground ?? themePalette(isDark).surfaceRaised,
    ...raised(role, isDark),
  };
}
