import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { PERIOD_LABEL_KEYS, type SpanPeriod } from '@/shared/app/period';
import { ChartLabel } from '@/shared/charts/ChartLabel';
import {
  colors,
  darkColors,
  iconSize,
  layout,
  slopToMinTapTarget,
  spacing,
  typography,
} from '@/theme';
import { denseExtent } from '@/shared/ui/DenseText';
import { Icon } from '@/shared/ui/Icon';
import { PressTarget } from '@/shared/ui/PressTarget';

/** The caption line the button sits on, at the dense text cap. */
export const PERIOD_CAPTION_LINE = denseExtent(typography.caption.lineHeight, 1);

const MARK_SIZE = iconSize.xs;
/** Wide enough for the longest of the five labels, so a press never moves the button. */
const BUTTON_WIDTH = denseExtent(typography.caption.fontSize, 2.4) + MARK_SIZE + spacing.xs;

interface SummaryCardPeriodButtonProps {
  period: SpanPeriod;
  /** Absent, the period is drawn as a label and not a button. */
  onPress?: (() => void) | undefined;
  /** Where the button sits in the card's row. */
  style: { top: number; right: number };
}

/**
 * The period of the card's plot, which a press steps to the next, or a bare label with no press. It is drawn
 * beside the plot, never inside its gesture, so a press is never a scrub or
 * the hero's tap. The press target reaches the platform minimum downwards and
 * sideways only, so it does not take the trophy's presses above it.
 */
export function SummaryCardPeriodButton({ period, onPress, style }: SummaryCardPeriodButtonProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  // The press reaches the minimum downwards and sideways, never up into the trophy's presses.
  const { top, bottom, ...sides } = slopToMinTapTarget(PERIOD_CAPTION_LINE, BUTTON_WIDTH);
  const ink = isDark ? darkColors.textSecondary : colors.textSecondary;
  const label = (
    <ChartLabel testID="summary-card-fitness-period">
      {t(PERIOD_LABEL_KEYS.short[period])}
    </ChartLabel>
  );

  if (!onPress) {
    return <View style={[styles.button, style]}>{label}</View>;
  }

  return (
    // press-area: a caption beside the plot that steps its period, drawn at the caption's own size and lifted to the tap floor by slop.
    <PressTarget
      testID="summary-card-period-button"
      accessibilityRole="button"
      accessibilityLabel={t(PERIOD_LABEL_KEYS.long[period])}
      accessibilityHint={t('summaryCardPeriod.hint')}
      onPress={onPress}
      hitSlop={{ ...sides, bottom: top + bottom }}
      style={[styles.button, style]}
    >
      {label}
      <Icon name="chevron-down" size={iconSize.xs} color={ink} />
    </PressTarget>
  );
}

const styles = StyleSheet.create({
  button: {
    position: 'absolute',
    width: BUTTON_WIDTH,
    height: PERIOD_CAPTION_LINE,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    borderRadius: layout.borderRadiusXs,
  },
});
