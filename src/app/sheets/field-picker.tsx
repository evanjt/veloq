import React from 'react';
import { View, FlatList, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useMetricSystem, useTheme } from '@/shared/app';
import { formatWeight } from '@/shared/format/weight';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { Row, SheetHeader, sheetScrollProps } from '@/shared/ui';
import { ALL_DATA_FIELDS, groupDataFields, useCaloriesWeight } from '@/features/recording';
import { colors, darkColors, spacing, typography } from '@/theme';
import type { DataFieldType } from '@/types';
import { goBack } from '@/shared/app/navigation';

/**
 * The data field picker for a recording tile, a sheet route opened with `openSheet` and answered
 * with the chosen `DataFieldType`. The fields are listed under their group captions.
 */

type PickerEntry =
  { kind: 'header'; key: string; title: string } | { kind: 'field'; field: DataFieldType };

function FieldPickerSheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { input, resolve } = useSheetRequest<'sheets/field-picker'>();
  const selectedField = input?.selectedField ?? null;
  const fields = ALL_DATA_FIELDS.filter((f) => !input?.excludedFields?.includes(f));
  const entries: PickerEntry[] = groupDataFields(fields).flatMap((group) => [
    {
      kind: 'header' as const,
      key: group.key,
      title: t(`recording.fieldGroups.${group.key}`),
    },
    ...group.fields.map((field) => ({ kind: 'field' as const, field })),
  ]);
  const caloriesWeight = useCaloriesWeight();
  const isMetric = useMetricSystem();

  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  return (
    <View style={styles.sheet}>
      <SheetHeader
        title={t('recording.settingsDataFields', 'Data fields')}
        onCancel={() => goBack()}
        cancelTestID="field-picker-cancel"
      />
      <FlatList
        testID="field-picker-list"
        data={entries}
        keyExtractor={(entry) => (entry.kind === 'header' ? `header-${entry.key}` : entry.field)}
        style={styles.list}
        initialNumToRender={entries.length}
        {...sheetScrollProps}
        renderItem={({ item }) => {
          if (item.kind === 'header') {
            return (
              <Text style={[styles.sectionHeader, { color: textSecondary }]}>{item.title}</Text>
            );
          }
          const field = item.field;
          const isSelected = field === selectedField;
          return (
            <Row
              behaviour="select"
              selected={isSelected}
              accessibilityLabel={t(`recording.fields.${field}`)}
              testID={`field-option-${field}`}
              onPress={() => resolve(field)}
            >
              <View style={styles.rowLabel}>
                <Text style={[styles.rowText, { color: textPrimary }]}>
                  {t(`recording.fields.${field}`)}
                </Text>
                {field === 'calories' ? (
                  <Text style={[styles.rowNote, { color: textSecondary }]}>
                    {caloriesWeight.ageAssumed
                      ? t('recording.caloriesMethod', { age: caloriesWeight.ageYears })
                      : t('recording.caloriesMethodProfileAge')}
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
  sectionHeader: {
    ...typography.sectionHeader,
    paddingTop: spacing.md,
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
