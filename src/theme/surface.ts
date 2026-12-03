import type { ViewStyle } from 'react-native';

import { colors, darkColors } from './colors';
import { layout, SHEET_CORNER_RADIUS } from './layout';
import { raised } from './shadows';

/** The four grounds a block of the app sits on, from the page up. */
export type SurfaceLevel = 'page' | 'card' | 'raised' | 'sheet';

export type SurfaceStyle = Pick<
  ViewStyle,
  | 'backgroundColor'
  | 'borderRadius'
  | 'borderTopLeftRadius'
  | 'borderTopRightRadius'
  | 'borderWidth'
  | 'borderColor'
  | 'shadowColor'
  | 'shadowOffset'
  | 'shadowOpacity'
  | 'shadowRadius'
  | 'elevation'
>;

function build(isDark: boolean): Record<SurfaceLevel, SurfaceStyle> {
  const palette = isDark ? darkColors : colors;
  return {
    page: { backgroundColor: palette.surfacePage },
    // A card is lifted off the page in dark by its ground as well as its edge.
    card: {
      backgroundColor: isDark ? darkColors.surfaceRaised : colors.surface,
      borderRadius: layout.borderRadius,
      ...raised('card', isDark),
    },
    raised: {
      backgroundColor: palette.surfaceRaised,
      borderRadius: layout.borderRadius,
      ...raised('elevated', isDark),
    },
    sheet: {
      backgroundColor: palette.surface,
      borderTopLeftRadius: SHEET_CORNER_RADIUS,
      borderTopRightRadius: SHEET_CORNER_RADIUS,
      ...raised('modal', isDark),
    },
  };
}

const SURFACES = { light: build(false), dark: build(true) } as const;

/**
 * The ground, corner and lift of a surface in one theme. The shadow and the dark edge come from
 * `raised`, so this adds no second elevation rule.
 */
export function surface(level: SurfaceLevel, isDark: boolean): SurfaceStyle {
  return SURFACES[isDark ? 'dark' : 'light'][level];
}
