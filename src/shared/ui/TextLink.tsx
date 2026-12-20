/**
 * A link drawn as text: the one place a text takes a press.
 *
 * `TextLink` stands on its own, under a paragraph or beside a separator, and
 * is drawn at its line height. Hit slop lifts that line to the platform
 * minimum vertically only, so two links side by side never reach into each
 * other across the gap between them.
 *
 * `InlineLink` sits inside a sentence. It is a nested text and takes the
 * sentence's line, which is WCAG 2.5.8's inline exception, so it carries no
 * target of its own. `scripts/lint-tap-targets.mjs` refuses a text with
 * `onPress` anywhere but here.
 */

import React from 'react';
import {
  StyleSheet,
  type AccessibilityState,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Text } from 'react-native-paper';
import type { MaterialCommunityIcons } from '@expo/vector-icons';

import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize, slopToMinTapTarget, typography } from '@/theme';

import { DENSE_TEXT_SCALE } from './DenseText';
import { FitText } from './FitText';
import { Icon } from './Icon';
import { PressTarget } from './PressTarget';
import { stackStyle } from './Stack';

/** The type roles a standalone link is drawn in. */
export type TextLinkSize = 'bodySmall' | 'bodySmallBold' | 'caption';

const LINK_ROW = stackStyle({ row: true, gap: 'xs' });

const LINK_SLOP: Record<TextLinkSize, ReturnType<typeof slopToMinTapTarget>> = {
  bodySmall: slopToMinTapTarget(typography.bodySmall.lineHeight),
  bodySmallBold: slopToMinTapTarget(typography.bodySmallBold.lineHeight),
  caption: slopToMinTapTarget(typography.caption.lineHeight),
};

export interface TextLinkProps {
  label: string;
  onPress: () => void;
  size?: TextLinkSize;
  /** A glyph drawn beside the text, before it or after it. */
  icon?: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  iconPosition?: 'leading' | 'trailing';
  /** A link by default; a press that changes this screen, such as a disclosure, is a button. */
  accessibilityRole?: 'link' | 'button';
  accessibilityState?: AccessibilityState;
  /**
   * One line that shrinks within its row and cuts its end with an ellipsis, so
   * the controls beside it keep their room.
   */
  truncate?: boolean;
  /**
   * A value on a row that cannot grow: one line, capped at the dense text
   * scale, that shrinks to fit rather than losing its end.
   */
  fit?: boolean;
  /** Outer spacing only. */
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function TextLink({
  label,
  onPress,
  size = 'bodySmall',
  icon,
  iconPosition = 'leading',
  accessibilityRole = 'link',
  accessibilityState,
  truncate = false,
  fit = false,
  style,
  testID,
}: TextLinkProps) {
  const { isDark } = useTheme();
  const tint = isDark ? darkColors.actionLink : colors.actionLink;
  const glyph = icon ? (
    <Icon name={icon} size={size === 'caption' ? iconSize.sm : iconSize.md} color={tint} />
  ) : null;
  const shrink = truncate || fit ? styles.shrink : undefined;

  return (
    <PressTarget
      testID={testID}
      onPress={onPress}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={label}
      accessibilityState={accessibilityState}
      hitSlop={LINK_SLOP[size]}
      style={[LINK_ROW, { minHeight: typography[size].lineHeight }, shrink, style]}
    >
      {iconPosition === 'leading' && glyph}
      {fit ? (
        <FitText
          maxFontSizeMultiplier={DENSE_TEXT_SCALE}
          style={[styles[size], styles.text, { color: tint }, shrink]}
        >
          {label}
        </FitText>
      ) : (
        <Text
          numberOfLines={truncate ? 1 : undefined}
          ellipsizeMode="tail"
          style={[styles[size], styles.text, { color: tint }, shrink]}
        >
          {label}
        </Text>
      )}
      {iconPosition === 'trailing' && glyph}
    </PressTarget>
  );
}

export interface InlineLinkProps {
  /** What a screen reader announces: the linked words themselves. */
  accessibilityLabel: string;
  onPress: () => void;
  children?: React.ReactNode;
  style?: StyleProp<TextStyle>;
}

/** A link inside a sentence, taking the sentence's own line. */
export function InlineLink({ accessibilityLabel, onPress, children, style }: InlineLinkProps) {
  const { isDark } = useTheme();
  return (
    <Text
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={accessibilityLabel}
      style={[styles.text, { color: isDark ? darkColors.actionLink : colors.actionLink }, style]}
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  text: {
    textDecorationLine: 'underline',
  },
  shrink: {
    flexShrink: 1,
    minWidth: 0,
  },
  bodySmall: {
    ...typography.bodySmall,
  },
  bodySmallBold: {
    ...typography.bodySmallBold,
  },
  caption: {
    ...typography.caption,
  },
});
