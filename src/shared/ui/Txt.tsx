/**
 * Text in one role of the type scale and one tone of ink.
 *
 * A screen names what a line is, `role="caption" tone="secondary"`, and the ink is read from the
 * active theme here. A style sheet that spreads a role and sets its colour by hand draws the same
 * caption a second way, and one of them drifts.
 */

import React from 'react';
import {
  Text as NativeText,
  type StyleProp,
  type TextInstance,
  type TextProps,
  type TextStyle,
} from 'react-native';
import { Text } from 'react-native-paper';

import { useTheme } from '@/shared/app';
import { spacing, themePalette, typography } from '@/theme';

import { DENSE_TEXT_SCALE } from './DenseText';
import { FIT_PROPS } from './FitText';
import { scaleTextStyle, useTextScaleOverride } from './TextScaleOverride';

export type TextRole = keyof typeof typography;

/** The five inks text is drawn in. Each holds 4.5:1 on the page and card grounds. */
export type TextTone = 'primary' | 'secondary' | 'tertiary' | 'accent' | 'danger';

export const TEXT_TONES: readonly TextTone[] = [
  'primary',
  'secondary',
  'tertiary',
  'accent',
  'danger',
];

const TONE_KEY = {
  primary: 'textPrimary',
  secondary: 'textSecondary',
  tertiary: 'textTertiary',
  accent: 'actionLink',
  danger: 'errorText',
} as const;

/** The ink of a tone in one theme. */
export function textTone(tone: TextTone, isDark: boolean): string {
  return themePalette(isDark)[TONE_KEY[tone]];
}

/** The style a role and tone draw in one theme. */
export function textStyle(role: TextRole, tone: TextTone, isDark: boolean): TextStyle {
  return { ...typography[role], color: textTone(tone, isDark) };
}

type TxtProps = Omit<TextProps, 'style' | 'role'> & {
  children: React.ReactNode;
  /** The type role. It stands in for the ARIA `role`; `accessibilityRole` carries that. */
  role?: TextRole;
  tone?: TextTone;
  /** Caps the system text size on a surface that cannot reflow, as `DenseText` does. */
  dense?: boolean;
  /** A value, unit, date or control label: held to one line and shrunk to fit, as `FitText` does. */
  fit?: boolean;
  style?: StyleProp<TextStyle>;
  /**
   * The native node, for a screen reader focus move. Paper's `Text` hands out an imperative handle
   * and not the host node, so a line given a ref is drawn on the platform `Text`, with the same
   * role and tone style.
   */
  ref?: React.RefObject<TextInstance | null>;
};

export function Txt({
  role = 'body',
  tone = 'primary',
  dense,
  fit,
  style,
  ref,
  ...props
}: TxtProps) {
  const { isDark } = useTheme();
  const override = useTextScaleOverride();
  const cap = {
    ...(dense && { maxFontSizeMultiplier: DENSE_TEXT_SCALE }),
    ...(fit && FIT_PROPS),
  };
  const base = [textStyle(role, tone, isDark), style];
  const drawn = override === null ? base : scaleTextStyle(base, override);
  const fixed = override === null ? undefined : { allowFontScaling: false };
  if (ref) return <NativeText {...cap} {...fixed} {...props} ref={ref} style={drawn} />;
  return <Text {...cap} {...fixed} {...props} style={drawn} />;
}

/** A caption line under a title or value, in the secondary ink and the scale's smallest gap. */
export function MetaLine({ style, ...props }: Omit<TxtProps, 'role' | 'tone'>) {
  return <Txt role="caption" tone="secondary" {...props} style={[META_LINE_GAP, style]} />;
}

const META_LINE_GAP: TextStyle = { marginTop: spacing.xxs };
