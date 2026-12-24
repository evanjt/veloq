/**
 * A `Row` that opens another screen: a leading icon, a title and an optional
 * value, drawn as one navigate-form row. The value moves under a wrapping title
 * when the two do not fit side by side, and always past the dense text cap.
 */

import React, { useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import type { IconName } from './Icon';
import { iconSize, spacing } from '@/theme';
import { Row } from './Row';
import { useLargeText } from './useLargeText';
import { composeAccessibilityLabel } from './accessibilityLabel';
import { Txt } from './Txt';
import { navRowLayout } from './navRowLayout';

interface NavRowProps {
  /** Omitted, the row has no leading glyph and its title sits at the row's edge. */
  icon?: IconName | undefined;
  title: string;
  subtitle?: string | undefined;
  /** Lines the subtitle may take when stacked. `all` lifts the limit for a row that holds several sentences. */
  subtitleLines?: number | 'all' | undefined;
  /**
   * Replaces the name the row announces, which otherwise is its title and subtitle. For a row
   * whose title does not name its target on its own.
   */
  accessibilityLabel?: string | undefined;
  onPress: () => void;
  /** Greys the row and stops its press. */
  disabled?: boolean;
  /**
   * `warning` draws the icon in the warning tone, for a row that reports a fixable failure.
   * `danger` draws the icon and the value in the error tone, for a row whose state blocks
   * something the athlete relies on.
   */
  tone?: 'warning' | 'danger' | undefined;
  /** `none` leaves the edges to a card that already pads them, as `Row` does. */
  inset?: 'row' | 'none' | undefined;
  testID?: string;
}

export function NavRow({
  icon,
  title,
  subtitle,
  subtitleLines = 2,
  accessibilityLabel,
  onPress,
  disabled,
  tone,
  inset,
  testID,
}: NavRowProps) {
  // Side by side, a title and value that do not fit both cut off, so the title
  // wraps and the value moves under it. The probe measures both on one line.
  const largeText = useLargeText();
  const [rowWidth, setRowWidth] = useState(0);
  const [titleWidth, setTitleWidth] = useState(0);
  const [valueWidth, setValueWidth] = useState(0);
  const stacked =
    (!!subtitle && subtitleLines === 'all') ||
    navRowLayout({
      rowWidth,
      titleWidth,
      valueWidth: subtitle ? valueWidth : 0,
      chromeWidth: ROW_CHROME_WIDTH,
      largeText,
    }) === 'stacked';
  // The title's half is held only until both texts are measured. A measured pair that sits
  // beside fits as drawn, and the floor would cut the value.
  const measured = rowWidth > 0 && titleWidth > 0 && valueWidth > 0;
  const subtitleTone = tone === 'danger' ? 'danger' : 'secondary';

  return (
    <Row
      testID={testID}
      inset={inset}
      behaviour="navigate"
      onPress={onPress}
      accessibilityLabel={accessibilityLabel ?? composeAccessibilityLabel(title, subtitle)}
      disabled={disabled}
      icon={icon}
      iconTone={tone}
    >
      {stacked ? (
        <View style={styles.stack}>
          <Txt>{title}</Txt>
          {subtitle ? (
            <Txt
              role="bodySmall"
              tone={subtitleTone}
              numberOfLines={subtitleLines === 'all' ? undefined : subtitleLines}
            >
              {subtitle}
            </Txt>
          ) : null}
        </View>
      ) : (
        <>
          <Txt style={[styles.titleBeside, !measured && styles.titleUnmeasured]} numberOfLines={1}>
            {title}
          </Txt>
          {subtitle ? (
            <Txt
              role="bodySmall"
              tone={subtitleTone}
              style={styles.subtitleBeside}
              numberOfLines={1}
            >
              {subtitle}
            </Txt>
          ) : null}
        </>
      )}
      {largeText ? null : (
        <View
          style={styles.probe}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          onLayout={(event: LayoutChangeEvent) => setRowWidth(event.nativeEvent.layout.width)}
        >
          <Txt
            onLayout={(event: LayoutChangeEvent) => setTitleWidth(event.nativeEvent.layout.width)}
          >
            {title}
          </Txt>
          {subtitle ? (
            <Txt
              role="bodySmall"
              onLayout={(event: LayoutChangeEvent) => setValueWidth(event.nativeEvent.layout.width)}
            >
              {subtitle}
            </Txt>
          ) : null}
        </View>
      )}
    </Row>
  );
}

/**
 * What a navigate row spends beside its text: its padding either side, the leading and trailing
 * glyphs, the gaps between the four, and the margin between title and value.
 */
const ROW_CHROME_WIDTH = spacing.md * 2 + iconSize.md * 2 + spacing.sm * 3 + spacing.xs;

const styles = StyleSheet.create({
  stack: {
    flex: 1,
  },
  titleBeside: {
    flexShrink: 1,
    flexGrow: 1,
  },
  titleUnmeasured: {
    minWidth: '50%',
  },
  subtitleBeside: {
    flexShrink: 1,
    marginRight: spacing.xs,
  },
  // Out of the flow and invisible, each text on a line of its own so it reports its drawn width.
  probe: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    opacity: 0,
    alignItems: 'flex-start',
  },
});
