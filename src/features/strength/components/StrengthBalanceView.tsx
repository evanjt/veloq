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

interface StrengthBalanceViewProps {
  visibleBalancePairs: StrengthBalancePair[];
}

/**
 * A split between two muscles has no better side, so each ratio draws neutral
 * rather than graded. The bands the ratios fall in are named in the (i) sheet.
 */
export const StrengthBalanceView = React.memo(function StrengthBalanceView({
  visibleBalancePairs,
}: StrengthBalanceViewProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const balanceCopy = (key: BalanceCopyKey) => t(key);
  const openInfo = useCallback(() => navigateTo('/sheets/strength-pairs-info'), []);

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
              <Text
                style={[styles.balanceRowTitle, isDark && styles.balanceRowTitleDark]}
                numberOfLines={1}
              >
                {pair.label}
              </Text>
              <Text style={[styles.balanceRatioText, isDark && styles.balanceRatioTextDark]}>
                {formatBalanceRatio(pair, balanceCopy)}
              </Text>
            </Stack>

            <View style={styles.balanceBarRow}>
              <Text
                style={[styles.balanceValueText, isDark && styles.balanceValueTextDark]}
                numberOfLines={1}
              >
                {pair.leftLabel} {formatSetCount(pair.leftWeightedSets)}
              </Text>
              <View style={styles.balanceScale}>
                <StrengthBalanceScale
                  leftWeightedSets={pair.leftWeightedSets}
                  rightWeightedSets={pair.rightWeightedSets}
                />
              </View>
              <Text
                style={[
                  styles.balanceValueText,
                  styles.balanceValueEnd,
                  isDark && styles.balanceValueTextDark,
                ]}
                numberOfLines={1}
              >
                {pair.rightLabel} {formatSetCount(pair.rightWeightedSets)}
              </Text>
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
  balanceRatioText: {
    ...typography.captionBold,
    color: colors.textPrimary,
  },
  balanceRatioTextDark: {
    color: darkColors.textPrimary,
  },
});
