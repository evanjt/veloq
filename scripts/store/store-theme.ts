/**
 * Store screenshot theme: the palette and layout ratios for the marketing
 * composites rendered by `scripts/store/store-screenshots.ts`. Every colour is a
 * token from the light theme. It lives beside the compositor and reads the
 * token file directly because `@/theme` pulls in react-native, which the
 * compositor does not run under.
 *
 * Never add a hex literal here; extend the token file first.
 */
import { colourTokens } from '@/theme/colourTokens.generated';
import { colorWithOpacity, darkColors, opacity } from '@/theme/colors';

const t = colourTokens.light;

export interface StorePalette {
  /** Stage base, top to bottom. */
  stageTop: string;
  stageBottom: string;
  /** The blue wash lower left and the gold wash behind the device. */
  washBlue: string;
  washBlueClear: string;
  washGold: string;
  washGoldClear: string;
  /** Track lines drawn behind everything. */
  line: string;
  /** Headline and subtitle. */
  cap: string;
  sub: string;
  /** The tick beside each privacy claim. */
  tick: string;
  /** Device bezel, dark on the light stage. */
  bezel: string;
  /** CSS box-shadow for the device. */
  shadow: string;
}

const shadow =
  `0 40px 90px ${colorWithOpacity(t['blue-800'], opacity.tint4)}, ` +
  `0 8px 24px ${colorWithOpacity(t['blue-800'], opacity.tint2)}`;

/** The shipped stage: light blue-and-gold, dark type. */
export const storePalette: StorePalette = {
  stageTop: t['neutral-25'],
  stageBottom: t['blue-50'],
  washBlue: t['blue-200'],
  washBlueClear: colorWithOpacity(t['blue-200'], 0),
  washGold: t['gold-100'],
  washGoldClear: colorWithOpacity(t['gold-100'], 0),
  line: colorWithOpacity(t['blue-500'], opacity.tint1),
  cap: t['blue-900'],
  sub: t['text-secondary'],
  tick: t['gold-600'],
  bezel: darkColors.surfacePage,
  shadow,
};

/**
 * The dark variant: the same blue and gold ramp, stepped down to a dark blue
 * stage with light type. Used by the store listing experiments only.
 */
const darkStorePalette: StorePalette = {
  stageTop: t['blue-900'],
  stageBottom: t['blue-800'],
  washBlue: t['blue-700'],
  washBlueClear: colorWithOpacity(t['blue-700'], 0),
  washGold: t['gold-800'],
  washGoldClear: colorWithOpacity(t['gold-800'], 0),
  line: colorWithOpacity(t['blue-300'], opacity.tint1),
  cap: t['neutral-0'],
  sub: t['neutral-200'],
  tick: t['gold-300'],
  bezel: darkColors.surfacePage,
  shadow,
};

export type StoreBackground = 'light' | 'dark';

/** The palette a background names. `light` is the shipped stage. */
export function storePaletteFor(background: StoreBackground): StorePalette {
  return background === 'dark' ? darkStorePalette : storePalette;
}

/**
 * Every dimension derives from canvas width, so one template covers every
 * store size at identical proportions.
 */
export const storeLayout = {
  padRatio: 0.078,
  capRatio: 0.078,
  subRatio: 0.44, // of cap
};
