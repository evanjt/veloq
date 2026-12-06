import React from 'react';
import { View, FlatList, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useMetricSystem, useTheme } from '@/shared/app';
import { formatWeight } from '@/shared/format/weight';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { Row, SheetHeader, sheetScrollProps } from '@/shared/ui';
import { ALL_DATA_FIELDS, CALORIES_ASSUMED_AGE, useCaloriesWeight } from '@/features/recording';
import { colors, darkColors, spacing, typography } from '@/theme';
import type { DataFieldType } from '@/types';
import { goBack } from '@/shared/app/navigation';

/**
 * The data field picker for a recording tile, a sheet route opened with `openSheet` and answered
 * with the chosen `DataFieldType`.
 */

export interface FieldPickerSheetInput {
  selectedField: DataFieldType | null;
  /** Fields the list leaves out, so adding a tile offers only a field not yet shown. */
  excludedFields?: readonly DataFieldType[];
}

function FieldPickerSheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { input, resolve } = useSheetRequest<FieldPickerSheetInput, DataFieldType>();
  const selectedField = input?.selectedField ?? null;
  const fields = ALL_DATA_FIELDS.filter((f) => !input?.excludedFields?.includes(f));
  const caloriesWeight = useCaloriesWeight();
  const isMetric = useMetricSystem();

  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const accentText = isDark ? darkColors.actionLink : colors.actionLink;

  return (
    <View style={styles.sheet}>
      <SheetHeader
        title={t('recording.settingsDataFields', 'Data fields')}
        onCancel={() => goBack()}
        cancelTestID="field-picker-cancel"
      />
      <FlatList
        testID="field-picker-list"
        data={fields}
        keyExtractor={(item) => item}
        style={styles.list}
        initialNumToRender={fields.length}
        {...sheetScrollProps}
        renderItem={({ item }) => {
          const isSelected = item === selectedField;
          return (
            <Row
              behaviour="select"
              selected={isSelected}
              accessibilityLabel={t(`recording.fields.${item}`)}
              testID={`field-option-${item}`}
              onPress={() => resolve(item)}
            >
              <View style={styles.rowLabel}>
                <Text style={[styles.rowText, { color: isSelected ? accentText : textPrimary }]}>
                  {t(`recording.fields.${item}`)}
                </Text>
                {item === 'calories' ? (
                  <Text style={[styles.rowNote, { color: textSecondary }]}>
                    {t('recording.caloriesMethod', { age: CALORIES_ASSUMED_AGE })}
                    {caloriesWeight.assumed
                      ? ` ${t('recording.caloriesDefaultWeight', { weight: formatWeight(caloriesWeight.weightKg, isMetric) })}`
                      : null}
                  </Text>
                ) : null}
              </View>
            </Row>
          );
        }}
      />
    </View>
  );
}

export default withScreenBoundary(FieldPickerSheetContent, 'Field picker');

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
    paddingBottom: spacing.lg,
  },
  list: {
    paddingHorizontal: spacing.md,
  },
  rowLabel: {
    flex: 1,
    paddingVertical: spacing.xs,
  },
  rowText: {
    ...typography.body,
  },
  rowNote: {
    ...typography.caption,
  },
});
