import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform, TextStyle } from 'react-native';

import { typeTokens } from './tokens.generated';

// Manrope is the app's face, embedded at build by the `expo-font` plugin in
// `app.json` from `assets/fonts/` at these three weights and no others. Both
// platforms resolve the one family name to the file for a weight: iOS groups
// the files by their typographic family, Android through the font family XML
// the plugin writes. A weight between the three draws the nearest file.
export const typeface = {
  family: 'Manrope',
  weights: ['400', '600', '700'],
} as const;

export type FaceWeight = (typeof typeface.weights)[number];

interface VeloqAccessibilityModule {
  boldText(): boolean;
}

/**
 * Whether the system's bold text setting was on at launch. The roles below are
 * spread into styles when their modules load, so the setting is read once, here,
 * and a change while the app runs shows at the next launch. With no native
 * module to ask (Jest, a web build) or a read that fails, it is off.
 */
function readBoldText(): boolean {
  try {
    return (
      requireOptionalNativeModule<VeloqAccessibilityModule>('VeloqAccessibility')?.boldText() ===
      true
    );
  } catch {
    return false;
  }
}

export const BOLD_TEXT = readBoldText();

// One file up the face's weights, the heaviest staying where it is.
const heavierFace: Record<FaceWeight, FaceWeight> = { '400': '600', '600': '700', '700': '700' };

/**
 * The bundled weight a requested one draws, rounding half up, as a medium label
 * becomes semibold. With bold text on it draws one file heavier: 400 as 600,
 * 600 as 700, and 700 stays, the heaviest the face ships.
 */
export function faceWeight(
  weight: TextStyle['fontWeight'],
  boldText: boolean = BOLD_TEXT
): FaceWeight {
  const numeric =
    weight === 'bold' ? 700 : weight === undefined || weight === 'normal' ? 400 : Number(weight);
  const nearest: FaceWeight =
    !Number.isFinite(numeric) || numeric < 500 ? '400' : numeric < 650 ? '600' : '700';
  return boldText ? heavierFace[nearest] : nearest;
}

const fontFamily = typeface.family;

// Numbers in a column or a live readout keep one width per digit.
const tabularFigures: TextStyle['fontVariant'] = ['tabular-nums'];

// The system monospaced design, for code and formulas only; `ui-monospace` is
// how iOS is asked for SF Mono, which it exposes to no app by family name.
const codeFamily = Platform.select({
  ios: 'ui-monospace',
  default: 'monospace',
});

export const typography = {
  // Headlines & Titles
  screenTitle: {
    fontFamily,
    fontSize: typeTokens.screenTitle.fontSize,
    fontWeight: faceWeight(typeTokens.screenTitle.fontWeight),
    lineHeight: typeTokens.screenTitle.lineHeight,
    letterSpacing: typeTokens.screenTitle.letterSpacing,
  },
  sectionTitle: {
    fontFamily,
    fontSize: typeTokens.sectionTitle.fontSize,
    fontWeight: faceWeight(typeTokens.sectionTitle.fontWeight),
    lineHeight: typeTokens.sectionTitle.lineHeight,
    letterSpacing: typeTokens.sectionTitle.letterSpacing,
  },
  cardTitle: {
    fontFamily,
    fontSize: typeTokens.cardTitle.fontSize,
    fontWeight: faceWeight(typeTokens.cardTitle.fontWeight),
    lineHeight: typeTokens.cardTitle.lineHeight,
    letterSpacing: typeTokens.cardTitle.letterSpacing,
  },

  // Body text
  body: {
    fontFamily,
    fontSize: typeTokens.body.fontSize,
    fontWeight: faceWeight(typeTokens.body.fontWeight),
    lineHeight: typeTokens.body.lineHeight,
  },
  bodyBold: {
    fontFamily,
    fontSize: typeTokens.bodyBold.fontSize,
    fontWeight: faceWeight(typeTokens.bodyBold.fontWeight),
    lineHeight: typeTokens.bodyBold.lineHeight,
  },
  bodySmall: {
    fontFamily,
    fontSize: typeTokens.bodySmall.fontSize,
    fontWeight: faceWeight(typeTokens.bodySmall.fontWeight),
    lineHeight: typeTokens.bodySmall.lineHeight,
  },
  bodySmallBold: {
    fontFamily,
    fontSize: typeTokens.bodySmallBold.fontSize,
    fontWeight: faceWeight(typeTokens.bodySmallBold.fontWeight),
    lineHeight: typeTokens.bodySmallBold.lineHeight,
  },
  bodyMedium: {
    fontFamily,
    fontSize: typeTokens.bodyMedium.fontSize,
    fontWeight: faceWeight(typeTokens.bodyMedium.fontWeight),
    lineHeight: typeTokens.bodyMedium.lineHeight,
  },
  bodyCompact: {
    fontFamily,
    fontSize: typeTokens.bodyCompact.fontSize,
    fontWeight: faceWeight(typeTokens.bodyCompact.fontWeight),
    lineHeight: typeTokens.bodyCompact.lineHeight,
  },
  bodyCompactBold: {
    fontFamily,
    fontSize: typeTokens.bodyCompactBold.fontSize,
    fontWeight: faceWeight(typeTokens.bodyCompactBold.fontWeight),
    lineHeight: typeTokens.bodyCompactBold.lineHeight,
  },

  // Stats & Metrics: every numeric role draws tabular figures
  // Hero timer for the recording screen; tabular numerals stop width jitter.
  statsHero: {
    fontFamily,
    fontSize: typeTokens.statsHero.fontSize,
    fontWeight: faceWeight(typeTokens.statsHero.fontWeight),
    lineHeight: typeTokens.statsHero.lineHeight,
    letterSpacing: typeTokens.statsHero.letterSpacing,
    fontVariant: tabularFigures,
  },
  heroNumber: {
    fontFamily,
    fontSize: typeTokens.heroNumber.fontSize,
    fontWeight: faceWeight(typeTokens.heroNumber.fontWeight),
    lineHeight: typeTokens.heroNumber.lineHeight,
    letterSpacing: typeTokens.heroNumber.letterSpacing,
    fontVariant: tabularFigures,
  },
  largeNumber: {
    fontFamily,
    fontSize: typeTokens.largeNumber.fontSize,
    fontWeight: faceWeight(typeTokens.largeNumber.fontWeight),
    lineHeight: typeTokens.largeNumber.lineHeight,
    letterSpacing: typeTokens.largeNumber.letterSpacing,
    fontVariant: tabularFigures,
  },
  headlineNumber: {
    fontFamily,
    fontSize: typeTokens.headlineNumber.fontSize,
    fontWeight: faceWeight(typeTokens.headlineNumber.fontWeight),
    lineHeight: typeTokens.headlineNumber.lineHeight,
    letterSpacing: typeTokens.headlineNumber.letterSpacing,
    fontVariant: tabularFigures,
  },
  statsValueLarge: {
    fontFamily,
    fontSize: typeTokens.statsValueLarge.fontSize,
    fontWeight: faceWeight(typeTokens.statsValueLarge.fontWeight),
    lineHeight: typeTokens.statsValueLarge.lineHeight,
    letterSpacing: typeTokens.statsValueLarge.letterSpacing,
    fontVariant: tabularFigures,
  },
  statsValue: {
    fontFamily,
    fontSize: typeTokens.statsValue.fontSize,
    fontWeight: faceWeight(typeTokens.statsValue.fontWeight),
    lineHeight: typeTokens.statsValue.lineHeight,
    letterSpacing: typeTokens.statsValue.letterSpacing,
    fontVariant: tabularFigures,
  },
  statsLabel: {
    fontFamily,
    fontSize: typeTokens.statsLabel.fontSize,
    fontWeight: faceWeight(typeTokens.statsLabel.fontWeight),
    lineHeight: typeTokens.statsLabel.lineHeight,
    letterSpacing: typeTokens.statsLabel.letterSpacing,
    textTransform: 'uppercase' as const,
  },
  // The header above a group of rows in a grouped list. Case comes from the
  // transform, so the string under it stays as the translation spells it.
  sectionHeader: {
    fontFamily,
    fontSize: typeTokens.sectionHeader.fontSize,
    fontWeight: faceWeight(typeTokens.sectionHeader.fontWeight),
    lineHeight: typeTokens.sectionHeader.lineHeight,
    letterSpacing: typeTokens.sectionHeader.letterSpacing,
    textTransform: 'uppercase' as const,
  },
  metricValue: {
    fontFamily,
    fontSize: typeTokens.metricValue.fontSize,
    fontWeight: faceWeight(typeTokens.metricValue.fontWeight),
    lineHeight: typeTokens.metricValue.lineHeight,
    fontVariant: tabularFigures,
  },
  // A cell in a table of numbers.
  tableValue: {
    fontFamily,
    fontSize: typeTokens.tableValue.fontSize,
    fontWeight: faceWeight(typeTokens.tableValue.fontWeight),
    lineHeight: typeTokens.tableValue.lineHeight,
    fontVariant: tabularFigures,
  },

  // Code and formulas
  code: {
    fontFamily: codeFamily,
    fontSize: typeTokens.code.fontSize,
    fontWeight: '400' as const,
    lineHeight: typeTokens.code.lineHeight,
  },

  // Small text
  caption: {
    fontFamily,
    fontSize: typeTokens.caption.fontSize,
    fontWeight: faceWeight(typeTokens.caption.fontWeight),
    lineHeight: typeTokens.caption.lineHeight,
  },
  captionBold: {
    fontFamily,
    fontSize: typeTokens.captionBold.fontSize,
    fontWeight: faceWeight(typeTokens.captionBold.fontWeight),
    lineHeight: typeTokens.captionBold.lineHeight,
  },
  label: {
    fontFamily,
    fontSize: typeTokens.label.fontSize,
    fontWeight: faceWeight(typeTokens.label.fontWeight),
    lineHeight: typeTokens.label.lineHeight,
    letterSpacing: typeTokens.label.letterSpacing,
    textTransform: 'uppercase' as const,
  },
  micro: {
    fontFamily,
    fontSize: typeTokens.micro.fontSize,
    fontWeight: faceWeight(typeTokens.micro.fontWeight),
    lineHeight: typeTokens.micro.lineHeight,
    letterSpacing: typeTokens.micro.letterSpacing,
  },

  // Pills & Badges
  // A number in a pill, a chip or a live chart readout.
  pillValue: {
    fontFamily,
    fontSize: typeTokens.pillValue.fontSize,
    fontWeight: faceWeight(typeTokens.pillValue.fontWeight),
    lineHeight: typeTokens.pillValue.lineHeight,
    fontVariant: tabularFigures,
  },
  pillLabel: {
    fontFamily,
    fontSize: typeTokens.pillLabel.fontSize,
    fontWeight: faceWeight(typeTokens.pillLabel.fontWeight),
    lineHeight: typeTokens.pillLabel.lineHeight,
    letterSpacing: typeTokens.pillLabel.letterSpacing,
    textTransform: 'uppercase' as const,
  },
  // A badge's count, record word or signed change, in tabular figures so a
  // count keeps its width as it changes.
  badge: {
    fontFamily,
    fontSize: typeTokens.badge.fontSize,
    fontWeight: faceWeight(typeTokens.badge.fontWeight),
    lineHeight: typeTokens.badge.lineHeight,
    fontVariant: tabularFigures,
  },

  // Tab bar labels: the weight carries the selection beside the glyph's fill and the colour.
  tabLabel: {
    fontFamily,
    fontSize: typeTokens.tabLabel.fontSize,
    fontWeight: faceWeight(typeTokens.tabLabel.fontWeight),
    lineHeight: typeTokens.tabLabel.lineHeight,
  },
  tabLabelSelected: {
    fontFamily,
    fontSize: typeTokens.tabLabelSelected.fontSize,
    fontWeight: faceWeight(typeTokens.tabLabelSelected.fontWeight),
    lineHeight: typeTokens.tabLabelSelected.lineHeight,
  },
} as const;
