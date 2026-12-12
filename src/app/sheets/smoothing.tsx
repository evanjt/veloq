import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { Row, SheetHeader } from '@/shared/ui';
import { goBack } from '@/shared/app/navigation';
import {
  SMOOTHING_PRESETS,
  getAutoSmoothingHint,
  getSmoothingPresetLabel,
} from '@/shared/math/smoothing';
import { colors, darkColors, spacing, layout, typography } from '@/theme';

/** The wellness smoothing picker, a sheet route opened with `openSheet` and answered with the chosen window. */

function SmoothingSheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { input, resolve } = useSheetRequest<'sheets/smoothing'>();
  const current = input?.window;
  const timeRange = input?.timeRange;

  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  return (
    <View style={styles.sheet}>
      <SheetHeader
        title={t('wellness.smoothingTitle' as never)}
        onCancel={() => goBack()}
        cancelTestID="smoothing-cancel"
      />
      <View style={styles.options}>
        {SMOOTHING_PRESETS.map((preset) => {
          const isSelected = current === preset.value;
          const label = getSmoothingPresetLabel(preset.value, t as never, timeRange);
          return (
            <React.Fragment key={String(preset.value)}>
              <Row
                testID={`smoothing-option-${preset.value}`}
                behaviour="select"
                selected={isSelected}
                accessibilityLabel={label}
                onPress={() => resolve(preset.value)}
              >
                <Text style={[styles.label, { color: textPrimary }]}>{label}</Text>
              </Row>
              {preset.value === 'auto' ? (
                <Text style={[styles.hint, { color: textSecondary }]}>
                  {getAutoSmoothingHint(t as never)}
                </Text>
              ) : null}
            </React.Fragment>
          );
        })}
      </View>
    </View>
  );
}

export default withScreenBoundary(SmoothingSheetContent, 'Smoothing');

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
    paddingBottom: layout.screenPadding,
  },
  options: {
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  label: {
    ...typography.body,
    flex: 1,
  },
  hint: {
    ...typography.caption,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.xs,
  },
});
