import React, { useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { colors, darkColors, iconSize, spacing, typography, stroke } from '@/theme';
import type { StrengthBalancePair } from '@/types';

import { formatSetCount, formatBalanceRatio, type BalanceCopyKey } from '../lib/formatting';
import { Card, IconButton, Stack } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { StrengthBalanceScale } from './StrengthBalanceScale';
import { FitText } from '@/shared/ui/FitText';
import { Txt } from '@/shared/ui/Txt';

interface StrengthBalanceViewProps {
  visibleBalancePairs: StrengthBalancePair[];
  /** The weighted sets a pair must reach across both sides to be judged, from the engine. */
  minBalanceWeightedSets: number;
}

/**
 * A split between two muscles has no better side, so each ratio draws neutral
 * rather than graded. The bands the ratios fall in are named in the (i) sheet.
 */
export const StrengthBalanceView = React.memo(function StrengthBalanceView({
  visibleBalancePairs,
  minBalanceWeightedSets,
}: StrengthBalanceViewProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const balanceCopy = (key: BalanceCopyKey) => t(key);
  const openInfo = useCallback(
    () =>
      navigateTo({
        pathname: '/sheets/strength-pairs-info',
        params: { minSignal: String(minBalanceWeightedSets) },
      }),
    [minBalanceWeightedSets]
  );

  if (visibleBalancePairs.length === 0) return null;

  return (
    <View style={styles.frame}>
      <Card
        variant="flat"
        testID="strength-volume-split"
        title={t('insights.strengthBalance.volumeSplit')}
        subtitle={t('insights.strengthBalance.formula')}
        titleAccessory={
          <IconButton accessibilityLabel={t('strength.pairsInfoTitle')} onPress={openInfo}>
            <Icon
              name="information-outline"
              size={iconSize.sm}
              color={isDark ? darkColors.textSecondary : colors.textSecondary}
            />
          </IconButton>
        }
      >
        {visibleBalancePairs.map((pair, index) => (
          <View
            key={pair.id}
            style={[
              styles.balanceRow,
              index > 0 && styles.balanceRowBorder,
              index > 0 && isDark && styles.balanceRowBorderDark,
            ]}
          >
            <Stack row justify="between" align="center" gap="sm">
              <Text style={[styles.balanceRowTitle, isDark && styles.balanceRowTitleDark]}>
                {pair.label}
              </Text>
              <Txt role="metricValue">{formatBalanceRatio(pair, balanceCopy)}</Txt>
            </Stack>

            <View style={styles.balanceBarRow}>
              <FitText style={[styles.balanceValueText, isDark && styles.balanceValueTextDark]}>
                {pair.leftLabel} {formatSetCount(pair.leftWeightedSets)}
              </FitText>
              <View style={styles.balanceScale}>
                <StrengthBalanceScale
                  leftWeightedSets={pair.leftWeightedSets}
                  rightWeightedSets={pair.rightWeightedSets}
                />
              </View>
              <FitText
                style={[
                  styles.balanceValueText,
                  styles.balanceValueEnd,
                  isDark && styles.balanceValueTextDark,
                ]}
              >
                {pair.rightLabel} {formatSetCount(pair.rightWeightedSets)}
              </FitText>
            </View>
          </View>
        ))}
      </Card>
    </View>
  );
});

const styles = StyleSheet.create({
  frame: {
    marginBottom: spacing.sm,
  },
  balanceRow: {
    paddingVertical: spacing.xsPlus,
  },
  balanceRowBorder: {
    borderTopWidth: stroke.hairline,
    borderTopColor: colors.border,
  },
  balanceRowBorderDark: {
    borderTopColor: darkColors.border,
  },
  balanceRowTitle: {
    ...typography.bodySmallBold,
    flex: 1,
    color: colors.textPrimary,
  },
  balanceRowTitleDark: {
    color: darkColors.textPrimary,
  },
  balanceBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.xs,
    gap: spacing.xs,
  },
  balanceValueText: {
    ...typography.caption,
    flexShrink: 1,
    color: colors.textSecondary,
  },
  balanceValueEnd: {
    textAlign: 'right',
  },
  balanceValueTextDark: {
    color: darkColors.textSecondary,
  },
  balanceScale: {
    flex: 1,
  },
});
