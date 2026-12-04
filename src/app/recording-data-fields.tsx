import React, { useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { Card, Row, ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { IconButton } from '@/shared/ui/IconButton';
import { Icon } from '@/shared/ui/Icon';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';
import {
  fieldsForMode,
  latestSportInMode,
  MAX_DATA_FIELDS,
  useRecordingPreferences,
} from '@/features/recording';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import type { FieldPickerSheetInput } from '@/app/sheets/field-picker';
import type { ActivityType, DataFieldType } from '@/types';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const FIELD_MODES = ['gps', 'indoor'] as const;

const MODE_LABEL_KEYS = {
  gps: 'recording.fieldModeGps',
  indoor: 'recording.fieldModeIndoor',
} as const;

function RecordingDataFieldsScreenContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const dataFields = useRecordingPreferences((s) => s.dataFields);
  const recordedActivityTypes = useRecordingPreferences((s) => s.recordedActivityTypes);

  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  const handleRemoveField = useCallback(
    (mode: string, sport: ActivityType | null, field: DataFieldType) => {
      const current = fieldsForMode(useRecordingPreferences.getState().dataFields, mode, sport);
      // A mode keeps at least one field.
      if (current.length <= 1) return;
      useRecordingPreferences.getState().setDataFields(
        mode,
        current.filter((f) => f !== field)
      );
    },
    []
  );

  // The same picker and the same write as a hold on a live tile, so the order can
  // be set by someone who never finds the hold.
  const openSheet = useSheetOpener();
  const handleEditTile = useCallback(
    async (mode: string, sport: ActivityType | null, index: number) => {
      const current = fieldsForMode(useRecordingPreferences.getState().dataFields, mode, sport);
      const result = await openSheet<FieldPickerSheetInput, DataFieldType>('sheets/field-picker', {
        selectedField: current[index] ?? null,
      });
      if (result.kind === 'selected') {
        useRecordingPreferences.getState().setSlotField(mode, index, result.value, sport);
      }
    },
    [openSheet]
  );

  const handleAddField = useCallback(
    async (mode: string, sport: ActivityType | null) => {
      const current = fieldsForMode(useRecordingPreferences.getState().dataFields, mode, sport);
      if (current.length >= MAX_DATA_FIELDS) return;
      const result = await openSheet<FieldPickerSheetInput, DataFieldType>('sheets/field-picker', {
        selectedField: null,
        excludedFields: current,
      });
      if (result.kind === 'selected' && !current.includes(result.value)) {
        useRecordingPreferences.getState().setDataFields(mode, [...current, result.value]);
      }
    },
    [openSheet]
  );

  return (
    <ScreenSafeAreaView testID="recording-data-fields-screen">
      <ScreenScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.section}>
          {FIELD_MODES.map((mode) => {
            const sport = latestSportInMode(mode, recordedActivityTypes);
            const selectedFields = fieldsForMode(dataFields, mode, sport);
            const atCap = selectedFields.length >= MAX_DATA_FIELDS;
            const canRemove = selectedFields.length > 1;
            return (
              <View key={mode} style={styles.modeFrame}>
                <Card variant="flat">
                  <View style={styles.modeHeader}>
                    <Text style={[styles.modeLabel, { color: textPrimary }]}>
                      {t(MODE_LABEL_KEYS[mode])}
                    </Text>
                    <Text
                      testID={`settings-field-count-${mode}`}
                      style={[styles.fieldCount, { color: textSecondary }]}
                    >
                      {sport
                        ? t('recording.fieldsSelectedFor', {
                            selected: selectedFields.length,
                            max: MAX_DATA_FIELDS,
                            sport: t(`activityTypes.${sport}` as never, sport) as string,
                          })
                        : t('recording.fieldsSelected', {
                            selected: selectedFields.length,
                            max: MAX_DATA_FIELDS,
                          })}
                    </Text>
                  </View>
                  <Text style={[styles.tileOrderTitle, { color: textPrimary }]}>
                    {t('recording.tileOrder')}
                  </Text>
                  <Text style={[styles.rowDescription, { color: textSecondary }]}>
                    {t('recording.tileOrderDescription')}
                  </Text>
                  <View style={styles.tileOrderList}>
                    {selectedFields.map((field, index) => {
                      const fieldLabel = t(`recording.fields.${field}`);
                      return (
                        <Row
                          key={field}
                          testID={`settings-tile-${mode}-${index}`}
                          behaviour="navigate"
                          accessibilityLabel={t('recording.tileSlotLabel', {
                            number: index + 1,
                            field: fieldLabel,
                          })}
                          onPress={() => handleEditTile(mode, sport, index)}
                          accessory={
                            canRemove ? (
                              <IconButton
                                testID={`settings-tile-remove-${mode}-${index}`}
                                accessibilityLabel={t('recording.removeField', {
                                  field: fieldLabel,
                                })}
                                onPress={() => handleRemoveField(mode, sport, field)}
                              >
                                <Icon name="close" size={iconSize.md} color={textSecondary} />
                              </IconButton>
                            ) : undefined
                          }
                        >
                          <Text style={[styles.tileNumber, { color: textSecondary }]}>
                            {index + 1}
                          </Text>
                          <Text style={[styles.linkText, { color: textPrimary }]}>
                            {fieldLabel}
                          </Text>
                        </Row>
                      );
                    })}
                    {atCap ? (
                      <Text
                        testID={`settings-cap-${mode}`}
                        style={[styles.capCaption, { color: textSecondary }]}
                      >
                        {t('recording.fieldsCapReached', { max: MAX_DATA_FIELDS })}
                      </Text>
                    ) : (
                      <Row
                        testID={`settings-add-${mode}`}
                        behaviour="navigate"
                        accessibilityLabel={t('recording.addField')}
                        onPress={() => handleAddField(mode, sport)}
                      >
                        <Text style={[styles.linkText, { color: textPrimary }]}>
                          {t('recording.addField')}
                        </Text>
                      </Row>
                    )}
                  </View>
                </Card>
              </View>
            );
          })}
        </View>
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  scrollContent: { paddingTop: spacing.sm },
  section: { paddingHorizontal: spacing.md, marginBottom: spacing.lg },
  modeFrame: { marginBottom: spacing.sm },
  rowDescription: { ...typography.caption, marginTop: spacing.xxs },
  modeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: spacing.sm,
  },
  modeLabel: { ...typography.bodyBold },
  fieldCount: { ...typography.caption },
  capCaption: { ...typography.caption, marginHorizontal: spacing.md, paddingVertical: spacing.sm },
  tileOrderTitle: { ...typography.bodyBold, marginTop: spacing.md },
  tileOrderList: {
    marginTop: spacing.xs,
    marginHorizontal: -spacing.md,
    marginBottom: -spacing.md,
  },
  tileNumber: {
    ...typography.bodyBold,
    fontVariant: ['tabular-nums'],
    minWidth: spacing.lg,
  },
  linkText: { ...typography.body, flex: 1 },
});

export default withScreenBoundary(RecordingDataFieldsScreenContent, 'RecordingDataFields');
