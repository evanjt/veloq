import { colors, colorWithOpacity, ink, opacity } from '@/theme';

// White text theme (used on any dark/satellite map, or dark theme + light map)
const WHITE_TEXT = {
  text: ink.white,
  textSecondary: colorWithOpacity(ink.white, opacity.strong),
  dot: colorWithOpacity(ink.white, opacity.disabled),
  divider: colorWithOpacity(ink.white, opacity.tint2),
  secondaryText: colorWithOpacity(ink.white, opacity.strong),
  shadow: colorWithOpacity(ink.black, opacity.strong),
};

// Dark text theme (only for light theme + light map)
const DARK_TEXT = {
  text: colors.textPrimary,
  textSecondary: colors.textSecondary,
  dot: colorWithOpacity(ink.black, opacity.tint4),
  divider: colorWithOpacity(ink.black, opacity.tint2),
  secondaryText: colors.textSecondary,
  shadow: colorWithOpacity(ink.white, opacity.strong),
};

// Gradient + text combos driven by app theme x map style
const GRADIENT = {
  // Light theme + light map: white wash blends into light UI
  lightLight: {
    top: [
      colorWithOpacity(ink.white, opacity.solid),
      colorWithOpacity(ink.white, opacity.disabled),
      'transparent',
    ] as const,
    bottom: [
      'transparent',
      colorWithOpacity(ink.white, opacity.pressed),
      colorWithOpacity(ink.white, opacity.solid),
    ] as const,
    ...DARK_TEXT,
  },
  // Light theme + dark map: subtle scrim, map already provides contrast
  lightDark: {
    top: [
      colorWithOpacity(ink.black, opacity.disabled),
      colorWithOpacity(ink.black, opacity.tint3),
      'transparent',
    ] as const,
    bottom: [
      'transparent',
      colorWithOpacity(ink.black, opacity.tint4),
      colorWithOpacity(ink.black, opacity.disabled),
    ] as const,
    ...WHITE_TEXT,
  },
  // Dark theme + light map: strong dark scrim to blend into dark UI
  darkLight: {
    top: [
      colorWithOpacity(ink.black, opacity.pressed),
      colorWithOpacity(ink.black, opacity.tint4),
      'transparent',
    ] as const,
    bottom: [
      'transparent',
      colorWithOpacity(ink.black, opacity.dim),
      colorWithOpacity(ink.black, opacity.pressed),
    ] as const,
    ...WHITE_TEXT,
  },
  // Dark theme + dark map: subtle scrim, everything already dark
  darkDark: {
    top: [
      colorWithOpacity(ink.black, opacity.disabled),
      colorWithOpacity(ink.black, opacity.tint3),
      'transparent',
    ] as const,
    bottom: [
      'transparent',
      colorWithOpacity(ink.black, opacity.tint4),
      colorWithOpacity(ink.black, opacity.pressed),
    ] as const,
    ...WHITE_TEXT,
  },
};

export function getGradientTheme(isDark: boolean, mapStyle: string) {
  const isMapDark = mapStyle === 'dark' || mapStyle === 'satellite';
  if (isDark) return isMapDark ? GRADIENT.darkDark : GRADIENT.darkLight;
  return isMapDark ? GRADIENT.lightDark : GRADIENT.lightLight;
}
