import React, { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native-paper';
import { useTheme } from '@/shared/app';
import {
  colors,
  darkColors,
  iconSize,
  layout,
  spacing,
  typography,
  themePalette,
  sizes,
  verdictColor,
} from '@/theme';
import { Row } from '@/shared/ui/Row';
import { Badge } from '@/shared/ui/Badge';
import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import type { Insight } from '@/types';
import { InsightRowTrend, rowTrendHistory } from './InsightRowTrend';
import {
  drawsRowTrend,
  insightGraphicColour,
  insightRowIcon,
  insightRowToneKey,
} from '../lib/insightCategory';
import { Icon } from '@/shared/ui/Icon';

interface InsightListCardProps {
  insight: Insight;
  onPress: (insight: Insight) => void;
}

/**
 * Every row is at least this tall, whatever it holds. The whole row is the
 * target, so it is the platform's tap-target minimum. A two-line sentence of
 * `bodyCompact` (36 dp) fits inside it, so a row never grows for its sentence;
 * only a larger system text size grows it.
 */
const ROW_HEIGHT = layout.minTapTarget;

/**
 * One insight in the list, as one row: its one icon, the category's in the
 * colour of its tone or the trophy for a record, the sentence at most two
 * lines at one type size, the experimental badge and the new dot, a small
 * trend for the types whose shape answers the card, and the chevron. The whole
 * row opens the sheet, which holds the full history labelled.
 */
export const InsightListCard = React.memo(function InsightListCard({
  insight,
  onPress,
}: InsightListCardProps) {
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  const { t } = useTranslation();
  const trend = drawsRowTrend(insight.category)
    ? rowTrendHistory(insight.supportingData?.history)
    : null;
  const mark = insightRowIcon(insight.category, insight.iconTone);
  const toneKey = insightRowToneKey(insight.iconTone);

  const handlePress = useCallback(() => onPress(insight), [onPress, insight]);

  return (
    <Row
      behaviour="navigate"
      dense
      inset="none"
      onPress={handlePress}
      accessibilityLabel={composeAccessibilityLabel(
        insight.line,
        toneKey ? t(toneKey) : null,
        insight.isNew && t('a11y.isNew'),
        insight.experimental && t('common.experimental')
      )}
      testID={`insight-card-${insight.id}`}
    >
      <View testID="insight-row" style={styles.row}>
        <Icon
          testID="insight-category-icon"
          name={mark.icon}
          size={iconSize.sm}
          color={verdictColor(mark.rung, isDark)}
        />
        <View style={styles.lineRow}>
          {/* The sentence keeps one type size and wraps to a second line; a third is cut. */}
          <Text
            testID="insight-line"
            numberOfLines={2}
            ellipsizeMode="tail"
            style={[styles.line, isDark && styles.lineDark]}
          >
            {insight.line}
          </Text>
          {insight.experimental ? (
            <Badge
              testID="insight-experimental"
              tone="neutral"
              size="sm"
              text={t('common.experimental')}
              isDark={isDark}
            />
          ) : null}
          {insight.isNew ? (
            <View style={[styles.newDot, { backgroundColor: palette.actionPrimary }]} />
          ) : null}
        </View>
        {trend ? (
          <InsightRowTrend
            history={trend}
            color={insightGraphicColour(insight.category, isDark)}
            isDark={isDark}
          />
        ) : null}
      </View>
    </Row>
  );
});

const styles = StyleSheet.create({
  row: {
    flex: 1,
    minHeight: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing.sm,
    gap: spacing.xsPlus,
  },
  lineRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  line: {
    ...typography.bodyCompact,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  lineDark: {
    color: darkColors.textPrimary,
  },
  newDot: {
    width: sizes.dotSm,
    height: sizes.dotSm,
    borderRadius: layout.borderRadiusFull,
  },
});
