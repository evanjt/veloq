/**
 * The title row of a card.
 *
 * Every card titled itself, at sizes from 11 to 18 and in two weights, some
 * uppercase and grey, so peer cards on one screen read as different ranks and
 * none was a heading. This is the one card title: the `cardTitle` type role in
 * the primary text colour, sentence case as written, carrying the header role
 * so a screen reader can move card to card. A control or a figure that belongs
 * to the title goes at the trailing edge as the accessory, a glyph that marks
 * what the card is about goes before it as the leading element, and a caption
 * that qualifies it goes under it as the subtitle.
 *
 * A card that leads with one figure, such as a curve's current best or a
 * trend's latest reading, puts it in the `value` slot, with the way it moved in
 * `trend`. The heading then reads the title, the figure and the direction as one
 * label, so a screen reader moving card to card hears each card's number without
 * stopping on it. A value that opens something takes `onValuePress`, and is then
 * a button at the tap-target minimum that names the figure and the direction
 * itself, after a heading that names the title.
 *
 * `Card` draws it from its `title`. A card a feature lays out itself, such as a
 * chart placed in a container its screen owns, renders it directly.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { FitText } from './FitText';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { iconSize, layout, spacing, themePalette, typography } from '@/theme';
import { Icon } from './Icon';
import { PressTarget } from './PressTarget';
import { Stack } from './Stack';

/** The way a header's value moved, and the ink its arrow takes when the move reads good or bad. */
export interface CardHeaderTrend {
  direction: 'up' | 'down' | 'flat';
  /** The arrow's colour. Unset, it takes the secondary text colour. */
  color?: string | undefined;
}

const TREND_ICON = {
  up: 'trending-up',
  down: 'trending-down',
  flat: 'trending-neutral',
} as const;

const TREND_WORD = {
  up: 'summaryCardChange.trend.rising',
  down: 'summaryCardChange.trend.falling',
  flat: 'summaryCardChange.trend.steady',
} as const;

export interface CardHeaderProps {
  title: string;
  /** A caption under the title that qualifies it, such as the span it covers. */
  subtitle?: string | undefined;
  /** A control or figure at the trailing edge: a picker, a count, a value. */
  accessory?: React.ReactNode;
  /** A glyph before the title that marks what the card is about. */
  leading?: React.ReactNode;
  /** A control set beside the title text, such as an info button for the card's method. */
  titleAccessory?: React.ReactNode;
  /** The one figure the card leads with, drawn at the trailing edge, formatted with its unit. */
  value?: string | undefined;
  /** The way the value moved, drawn as an arrow before it. Ignored without a value. */
  trend?: CardHeaderTrend | undefined;
  /** Makes the value a button, such as one that opens the figure's history. */
  onValuePress?: (() => void) | undefined;
  /** What pressing the value does, read after its label. */
  valueAccessibilityHint?: string | undefined;
  /** What a screen reader hears for the title, when it carries more than the text shown. */
  titleLabel?: string | undefined;
  /** What a screen reader hears for the subtitle, when it carries more than the text shown. */
  subtitleLabel?: string | undefined;
  /** Title and subtitle each hold one line and shrink to fit it, so the header's height is fixed. */
  singleLine?: boolean | undefined;
  testID?: string | undefined;
}

export function CardHeader({
  title,
  subtitle,
  accessory,
  leading,
  titleAccessory,
  value,
  trend,
  onValuePress,
  valueAccessibilityHint,
  titleLabel,
  subtitleLabel,
  singleLine,
  testID,
}: CardHeaderProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  const shown = value != null && value !== '' ? value : undefined;
  const trendWord = shown != null && trend ? t(TREND_WORD[trend.direction]) : undefined;
  const figureLabel =
    shown != null ? [shown, trendWord].filter((part) => part != null).join(', ') : undefined;
  // A pressable value is its own stop and names itself, so the heading names the title alone
  // and the figure is not read twice.
  const headingLabel =
    figureLabel != null && onValuePress == null
      ? `${titleLabel ?? title}, ${figureLabel}`
      : titleLabel;
  const Line = singleLine ? FitText : Text;

  const figure =
    shown != null ? (
      <Stack
        row
        gap="xs"
        accessibilityElementsHidden={onValuePress == null}
        importantForAccessibility={onValuePress == null ? 'no-hide-descendants' : 'auto'}
      >
        {trend ? (
          <Icon
            testID={testID ? `${testID}-trend` : undefined}
            name={TREND_ICON[trend.direction]}
            size={iconSize.sm}
            color={trend.color ?? palette.textSecondary}
          />
        ) : null}
        <Text
          testID={testID ? `${testID}-value` : undefined}
          style={[styles.value, { color: palette.textPrimary }]}
        >
          {shown}
        </Text>
      </Stack>
    ) : null;

  const heading = (
    <Line
      testID={testID ? `${testID}-title` : undefined}
      accessibilityRole="header"
      accessibilityLabel={headingLabel}
      style={[styles.title, { color: palette.textPrimary }]}
    >
      {title}
    </Line>
  );

  const titleBlock = (
    <View style={styles.titleBlock}>
      {titleAccessory == null ? (
        heading
      ) : (
        <View style={styles.titleLine}>
          {heading}
          {titleAccessory}
        </View>
      )}
      {subtitle != null && (
        <Line
          testID={testID ? `${testID}-subtitle` : undefined}
          accessibilityLabel={subtitleLabel}
          style={[styles.subtitle, { color: palette.textSecondary }]}
        >
          {subtitle}
        </Line>
      )}
    </View>
  );

  return (
    <View testID={testID} style={styles.row}>
      {leading == null ? (
        titleBlock
      ) : (
        <View style={styles.leadingBlock}>
          {leading}
          {titleBlock}
        </View>
      )}
      {figure != null && onValuePress != null ? (
        <PressTarget
          testID={testID ? `${testID}-value-button` : undefined}
          accessibilityRole="button"
          accessibilityLabel={figureLabel}
          accessibilityHint={valueAccessibilityHint}
          onPress={onValuePress}
          style={styles.valueTarget}
        >
          {figure}
        </PressTarget>
      ) : (
        figure
      )}
      {accessory}
    </View>
  );
}

const styles = StyleSheet.create({
  // A control that cannot share the line with the title moves under it, so the title wraps at
  // spaces and is not broken inside a word.
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  titleBlock: {
    flexShrink: 1,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 1,
  },
  leadingBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 1,
  },
  title: {
    ...typography.cardTitle,
  },
  subtitle: {
    ...typography.caption,
  },
  valueTarget: {
    minHeight: layout.minTapTarget,
    minWidth: layout.minTapTarget,
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  value: {
    ...typography.bodyBold,
  },
});
