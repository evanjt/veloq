import { radiusTokens, sizeTokens, spacingTokens } from './tokens.generated';

/**
 * The spacing and radius scales.
 *
 * The radius scale is what the app already draws rather than what it used to
 * declare: 4, 8, 12, 16, 20, 24 and full. The old scale named 4, 8, 16 and 24,
 * so 12 and 20 were the two most-drawn radii with no token at all, and every
 * one of their call sites was a literal. 28 is Material's extra-large shape,
 * the top corners of an Android bottom sheet.
 *
 * The two micro steps, 2 and 6, are spacing rather than radius. A chart reads
 * the same rungs as everything else, because a 2 pt gap on a badge is the same
 * 2 pt gap a chart axis wants.
 */
export const spacing = {
  // Base spacing scale (8px base unit)
  xxs: spacingTokens['space-xxs'],
  xs: spacingTokens['space-xs'],
  xsPlus: spacingTokens['space-xs-plus'],
  sm: spacingTokens['space-sm'],
  // The half-step between 8 and 16. The ladder doubled there and the app drew
  // into the gap anyway, a 10 at 30 sites and a 12 at 29, so an off-ladder
  // padding had nowhere to fold to. 12 matches layout.borderRadiusMd, so the
  // two scales agree on the rung.
  smPlus: spacingTokens['space-sm-plus'],
  md: spacingTokens['space-md'],
  lg: spacingTokens['space-lg'],
  xl: spacingTokens['space-xl'],
  xxl: spacingTokens['space-xxl'],
} as const;

/**
 * Each platform's own tap-target minimum, not one number for both: 44 pt on
 * iOS from the Human Interface Guidelines, 48 dp on Android from Material.
 * Neither is on the 8 pt grid and neither is meant to be.
 */
export const MIN_TAP_TARGET = {
  ios: sizeTokens['tap-target-ios'],
  android: sizeTokens['tap-target-android'],
} as const;

/**
 * The height each kind of control is drawn at. A control is drawn at its rung
 * and reaches `MIN_TAP_TARGET` through hit slop, so the target holds while a
 * filter row or a button bar stays compact.
 */
export const controlHeight = {
  // A selector chip: a bodyCompact line, 18, with 4 above and below.
  chip: sizeTokens['control-chip'],
  // A small button: a bodySmall line with 6 above and below.
  buttonSm: sizeTokens['control-button-sm'],
  // A button, and the square an icon-only button is drawn in.
  button: sizeTokens['control-button'],
} as const;

/**
 * The sizes of the small elements several screens draw, so each draws at one size everywhere. A
 * size only one component draws stays in that component, listed in
 * `scripts/style-size-geometry.json` with its reason.
 */
export const sizes = {
  // The square or circle an `iconSize.md` glyph sits in beside a card's title.
  iconTile: sizeTokens['icon-tile'],
  // The tile an icon sits in at the head of a detail sheet.
  iconTileLg: sizeTokens['icon-tile-lg'],
  // The athlete's photo in a row, and at the head of the account screen.
  avatar: sizeTokens.avatar,
  avatarLg: sizeTokens['avatar-lg'],
  // A legend, zone or unread dot; a status or timeline dot; a current or highlighted point.
  dotSm: sizeTokens['dot-sm'],
  dot: sizeTokens.dot,
  dotLg: sizeTokens['dot-lg'],
  // The round knob of a range or trim handle, and the grip line drawn across it.
  handle: sizeTokens.handle,
  handleGripWidth: sizeTokens['handle-grip-width'],
  handleGripHeight: sizeTokens['handle-grip-height'],
} as const;

/**
 * The equipment drawn for a loaded weight: a plate's height and width run from the lightest to the
 * heaviest, and a bar's lengths and thickness are the same for every load.
 */
export const equipmentSizes = {
  plateHeightMin: sizeTokens['plate-height-min'],
  plateHeightMax: sizeTokens['plate-height-max'],
  plateWidthMin: sizeTokens['plate-width-min'],
  plateWidthMax: sizeTokens['plate-width-max'],
  barThickness: sizeTokens['bar-thickness'],
  barGrip: sizeTokens['bar-grip'],
  barEnd: sizeTokens['bar-end'],
} as const;

export const layout = {
  screenPadding: spacingTokens['screen-padding'],
  cardPadding: spacingTokens['card-padding'],
  cardMargin: spacingTokens['card-margin'],
  borderRadiusXs: radiusTokens['radius-xs'], // Tiny elements (dots, progress bars)
  borderRadiusSm: radiusTokens['radius-sm'],
  borderRadiusMd: radiusTokens['radius-md'], // Chips, small cards, inline controls
  borderRadius: radiusTokens.radius,
  borderRadiusXl: radiusTokens['radius-xl'], // Sheets, large pills
  borderRadiusLg: radiusTokens['radius-lg'], // Large pills, rounded containers
  borderRadiusXxl: radiusTokens['radius-xxl'], // Android bottom sheet top corners
  borderRadiusFull: radiusTokens['radius-full'], // Circles
  recordFabSize: sizeTokens['record-fab'], // Floating record button diameter
  // The app icon drawn inside the app, with the home screen's corner: the
  // system masks an icon at about 22.5 % of its side.
  borderRadiusAppIcon: 18,
  // The widest a single column of screen content is drawn. A wider window,
  // a tablet or a phone in landscape, centres the column in it. It matches
  // Material's 640 dp cap on a modal bottom sheet, so a sheet and the screen
  // under it share one width.
  maxContentWidth: 640,
  // A key or stepper button the set editor draws large enough to hit between sets.
  largeControl: 56,
  // The map's layers menu: a row's padding, two glyphs and their gaps (96)
  // plus a 144 label column, which holds two sport names of the activity
  // legend on one line. The line keys are swatches with no caption, so the
  // legend is the widest key, and a longer label or legend wraps.
  mapLayersMenuWidth: 240,
} as const;
