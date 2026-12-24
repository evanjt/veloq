import { MD3LightTheme, MD3DarkTheme, configureFonts } from 'react-native-paper';

import { md3DarkScheme, md3LightScheme } from './md3Scheme';
import { faceWeight, typeface } from './typography';
export type {
  VerdictRung,
  InsightTone,
  ChartStream,
  SportFamilyName,
  StorageLabelKey,
} from './colors';

export {
  colors,
  darkColors,
  brand,
  nativeColours,
  opacity,
  zoneColorsDark,
  zoneColorsLight,
  colorWithOpacity,
  mixColour,
  sequentialRamp,
  divergingRamp,
  directionPair,
  sportFamilyColours,
  storagePalette,
  mapLayerColors,
  chartStreamColors,
  chartStreamColour,
  sectionPaletteInk,
  sectionNumberInk,
  swipeAction,
  mapStylePreview,
  verdict,
  verdictColor,
  trophyMetal,
  verdictFill,
  insightToneColor,
  recording,
  contributionRamp,
  contributionTint,
  bodyDiagram,
  shaderWarmup,
  ink,
  loupeChrome,
  sectionPalette,
  routePalette,
  sectionPaletteIndex,
  routePaletteExpression,
} from './colors';
export { colourTokens, type ColourToken } from './colourTokens.generated';
export { zoneColour, zoneTint } from './zoneColour';
export {
  themePalette,
  themedStyles,
  mapPalette,
  colourIndexExpression,
  type Palette,
  type MapBase,
  type MapDivStep,
  type MapPalette,
  type MapLayerColours,
  type VectorMapPalette,
  type SatelliteMapPalette,
} from './palette';
export { chartHeight } from './chartConstants';
export { spacing, controlHeight, sizes, equipmentSizes, MIN_TAP_TARGET } from './spacing';
export { layout, SHEET_CORNER_RADIUS } from './layout';
export { surface, type SurfaceLevel, type SurfaceStyle } from './surface';
export { iconSize, type IconSize } from './iconSize';
export { stroke } from './stroke';
export { navigationTheme } from './navigationTheme';
export { floatingLayers, layers } from './layers';
export { gapBetweenTargets, minTapTarget, slopToMinTapTarget } from './tapTarget';
export { typography, scaledType } from './typography';
export { faceWeight } from './typography';
export {
  BRAND_FAMILIES,
  FAMILY_BARS,
  FAMILY_EXEMPTIONS,
  TOKEN_FAMILIES,
  TOKEN_GROUNDS,
  UNDER_BAR,
  type TokenFamily,
} from './tokenFamilies';
export {
  shadows,
  raised,
  createShadow,
  smallElementShadow,
  mapTextShadow,
  chartLabelHalo,
} from './shadows';
export {
  chartStyles,
  PERFORMANCE_PLACEHOLDER_HEIGHT,
  PERFORMANCE_PLOT_HEIGHT,
} from './chartStyles';
export {
  duration,
  easing,
  easingCurve,
  motionPairs,
  motionPresets,
  cameraMove,
  type MotionDuration,
} from './motion';

// Paper's own controls (menus, snackbars, inputs) draw the app's face, and its
// medium-weight labels the nearest weight the face ships.
const paperFonts = configureFonts({
  config: Object.fromEntries(
    Object.entries(MD3LightTheme.fonts).map(([variant, style]) => [
      variant,
      {
        fontFamily: typeface.family,
        ...('fontWeight' in style && {
          fontWeight: faceWeight(style.fontWeight),
        }),
      },
    ])
  ),
});

export const lightTheme = {
  ...MD3LightTheme,
  colors: md3LightScheme,
  fonts: paperFonts,
};

export const darkTheme = {
  ...MD3DarkTheme,
  colors: md3DarkScheme,
  fonts: paperFonts,
};
