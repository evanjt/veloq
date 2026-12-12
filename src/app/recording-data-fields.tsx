import React, { useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { Card, PressTarget, ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { useTextScaleColumns } from '@/shared/ui/useLargeText';
import { Icon } from '@/shared/ui/Icon';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import {
  colors,
  darkColors,
  iconSize,
  minTapTarget,
  slopToMinTapTarget,
  spacing,
  stroke,
  typography,
} from '@/theme';
import {
  fieldsForMode,
  latestSportInMode,
  MAX_DATA_FIELDS,
  useRecordingPreferences,
  fieldGridCells,
  tileBorders,
  TILE_COLUMNS,
} from '@/features/recording';
import { useSheetOpener } from '@/shared/app/sheetRequest';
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

  const columns = useTextScaleColumns(TILE_COLUMNS);
  const cellWidth = columns === 1 ? '100%' : '50%';
  const borderColor = isDark ? darkColors.border : colors.border;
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
      const result = await openSheet('sheets/field-picker', {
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
      const result = await openSheet('sheets/field-picker', {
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
          <View testID="data-fields-instruction" style={styles.instruction}>
            <Text style={[styles.tileOrderTitle, { color: textPrimary }]}>
              {t('recording.tileOrder')}
            </Text>
            <Text style={[styles.rowDescription, { color: textSecondary }]}>
              {t('recording.tileOrderDescription')}
            </Text>
          </View>
          {FIELD_MODES.map((mode) => {
            const sport = latestSportInMode(mode, recordedActivityTypes);
            const selectedFields = fieldsForMode(dataFields, mode, sport);
            const atCap = selectedFields.length >= MAX_DATA_FIELDS;
            const canRemove = selectedFields.length > 1;
            const cells = fieldGridCells(selectedFields, MAX_DATA_FIELDS);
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
                  <View style={styles.grid}>
                    {cells.map((cell, index) => {
                      const borders = tileBorders(index, cells.length, columns);
                      const cellStyle = [
                        styles.cell,
                        {
                          width: cellWidth,
                          borderRightWidth: borders.right ? stroke.hairline : 0,
                          borderBottomWidth: borders.bottom ? stroke.hairline : 0,
                          borderColor,
                        },
                      ];
                      if (cell.kind === 'add') {
                        return (
                          // press-area: the empty cell of the tile grid, which adds a field
                          <PressTarget
                            key="add"
                            testID={`settings-add-${mode}`}
                            accessibilityRole="button"
                            accessibilityLabel={t('recording.addField')}
                            onPress={() => handleAddField(mode, sport)}
                            style={[cellStyle, styles.addCell, { borderColor: textSecondary }]}
                          >
                            <Text style={[styles.cellText, { color: textSecondary }]}>
                              {t('recording.addField')}
                            </Text>
                          </PressTarget>
                        );
                      }
                      const fieldLabel = t(`recording.fields.${cell.field}`);
                      return (
                        <View key={cell.field} style={cellStyle}>
                          {/* press-area: a tile of the grid, which opens its field choice */}
                          <PressTarget
                            testID={`settings-tile-${mode}-${index}`}
                            accessibilityRole="button"
                            accessibilityLabel={t('recording.tileSlotLabel', {
                              number: index + 1,
                              field: fieldLabel,
                            })}
                            onPress={() => handleEditTile(mode, sport, index)}
                            style={[styles.cellPress, canRemove && styles.cellPressRemovable]}
                          >
                            <Text
                              style={[styles.cellText, { color: textPrimary }]}
                              numberOfLines={2}
                            >
                              {fieldLabel}
                            </Text>
                          </PressTarget>
                          {canRemove ? (
                            // press-area: the remove mark in the corner of a tile, sized to the tile and not to a button
                            <PressTarget
                              testID={`settings-tile-remove-${mode}-${index}`}
                              accessibilityRole="button"
                              accessibilityLabel={t('recording.removeField', { field: fieldLabel })}
                              hitSlop={slopToMinTapTarget(iconSize.md, iconSize.md)}
                              onPress={() => handleRemoveField(mode, sport, cell.field)}
                              style={styles.removeButton}
                            >
                              <Icon name="close" size={iconSize.md} color={textSecondary} />
                            </PressTarget>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                  {atCap ? (
                    <Text
                      testID={`settings-cap-${mode}`}
                      style={[styles.capCaption, { color: textSecondary }]}
                    >
                      {t('recording.fieldsCapReached', { max: MAX_DATA_FIELDS })}
                    </Text>
                  ) : null}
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
  instruction: { marginBottom: spacing.sm },
  tileOrderTitle: { ...typography.bodyBold },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { minHeight: minTapTarget, justifyContent: 'center' },
  addCell: {
    borderStyle: 'dashed',
    borderWidth: stroke.hairline,
    alignItems: 'center',
  },
  cellPress: {
    flex: 1,
    minHeight: minTapTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  // Clears the remove icon: 8 dp from the edge plus the icon's own width.
  cellPressRemovable: { paddingRight: spacing.sm + iconSize.md + spacing.sm },
  cellText: { ...typography.body },
  removeButton: {
    position: 'absolute',
    right: spacing.sm,
    top: (minTapTarget - iconSize.md) / 2,
  },
});

export default withScreenBoundary(RecordingDataFieldsScreenContent, 'RecordingDataFields');
