import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { Row, SheetHeader } from '@/shared/ui';
import { TILE_CACHE_BUDGET_CHOICES_MB } from '@/features/maps';
import { colors, darkColors, spacing, typography } from '@/theme';
import { goBack } from '@/shared/app/navigation';

function TileCacheBudgetSheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { input, resolve } = useSheetRequest<'sheets/tile-cache-budget'>();
  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;

  return (
    <View testID="settings-tile-cache-picker" style={styles.sheet}>
      <SheetHeader
        title={t('settings.tileCacheLimit')}
        onCancel={() => goBack()}
        cancelTestID="settings-tile-cache-cancel"
      />
      {TILE_CACHE_BUDGET_CHOICES_MB.map((mb) => {
        const selected = mb === input?.budgetMb;
        const label = `${mb} MB`;
        return (
          <Row
            key={mb}
            testID={`settings-tile-cache-choice-${mb}`}
            behaviour="select"
            selected={selected}
            accessibilityLabel={label}
            onPress={() => resolve(mb)}
          >
            <Text style={[styles.label, { color: textPrimary }]}>{label}</Text>
          </Row>
        );
      })}
    </View>
  );
}

export default withScreenBoundary(TileCacheBudgetSheetContent, 'Tile cache budget');

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
    paddingBottom: spacing.xl,
  },
  label: {
    ...typography.body,
    flex: 1,
  },
});
