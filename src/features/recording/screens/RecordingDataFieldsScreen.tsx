import React, { useCallback, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { Card, PressTarget, ScreenSafeAreaView } from '@/shared/ui';
import { useLargeText, useTextScaleColumns } from '@/shared/ui/useLargeText';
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
  layoutCards,
  MAX_DATA_FIELDS,
  useSuppliedMetrics,
  useRecordingPreferences,
  tileBorders,
  TILE_COLUMNS,
} from '@/features/recording';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import type { ActivityType, DataFieldType } from '@/types';
import { SettingsScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const MODE_LABEL_KEYS = {
  gps: 'recording.fieldModeGps',
  indoor: 'recording.fieldModeIndoor',
} as const;

function RecordingDataFieldsScreenContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const dataFields = useRecordingPreferences((s) => s.dataFields);
  const recordedActivityTypes = useRecordingPreferences((s) => s.recordedActivityTypes);
  const supplied = useSuppliedMetrics();
  const cards = useMemo(() => layoutCards(recordedActivityTypes), [recordedActivityTypes]);

  const columns = useTextScaleColumns(TILE_COLUMNS);
  const largeText = useLargeText();
  const cellWidth = columns === 1 ? '100%' : '50%';
  const borderColor = isDark ? darkColors.border : colors.border;
  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  const handleRemoveField = useCallback(
    (mode: string, sport: ActivityType | null, key: string, field: DataFieldType) => {
      const { dataFields } = useRecordingPreferences.getState();
      const current = fieldsForMode(dataFields, mode, sport, supplied);
      // A mode keeps at least one field.
      if (current.length <= 1) return;
      useRecordingPreferences.getState().setDataFields(
        key,
        current.filter((f) => f !== field)
      );
    },
    [supplied]
  );

  // The same picker and the same write as a hold on a live tile, so the order can
  // be set by someone who never finds the hold.
  const openSheet = useSheetOpener();
  const handleEditTile = useCallback(
    async (mode: string, sport: ActivityType | null, index: number) => {
      const current = fieldsForMode(
        useRecordingPreferences.getState().dataFields,
        mode,
        sport,
        supplied
      );
      const result = await openSheet('sheets/field-picker', {
        selectedField: current[index] ?? null,
      });
      if (result.kind === 'selected') {
        useRecordingPreferences.getState().setSlotField(mode, index, result.value, sport, supplied);
      }
    },
    [openSheet, supplied]
  );

  const handleAddField = useCallback(
    async (mode: string, sport: ActivityType | null, key: string) => {
      const current = fieldsForMode(
        useRecordingPreferences.getState().dataFields,
        mode,
        sport,
        supplied
      );
      if (current.length >= MAX_DATA_FIELDS) return;
      const result = await openSheet('sheets/field-picker', {
        selectedField: null,
        excludedFields: current,
      });
      if (result.kind === 'selected' && !current.includes(result.value)) {
        useRecordingPreferences.getState().setDataFields(key, [...current, result.value]);
      }
    },
    [openSheet, supplied]
  );

  return (
    <ScreenSafeAreaView testID="recording-data-fields-screen">
      <SettingsScreen>
        <View style={styles.section}>
          <View testID="data-fields-instruction" style={styles.instruction}>
            <Text style={[styles.tileOrderTitle, { color: textPrimary }]}>
              {t('recording.tileOrder')}
            </Text>
            <Text style={[styles.rowDescription, { color: textSecondary }]}>
              {t('recording.tileOrderDescription')}
            </Text>
          </View>
          {cards.map(({ mode, sport, key }, cardIndex) => {
            // The first card of a mode keeps the mode's id, a later family adds its own.
            const id =
              cardIndex > 0 && cards[cardIndex - 1]?.mode === mode ? key.replace(':', '-') : mode;
            const selectedFields = fieldsForMode(dataFields, mode, sport, supplied);
            const atCap = selectedFields.length >= MAX_DATA_FIELDS;
            const canRemove = selectedFields.length > 1;
            return (
              <View key={key} style={styles.modeFrame}>
                <Card variant="flat">
                  <View
                    testID={`data-fields-header-${id}`}
                    style={[styles.modeHeader, largeText && styles.modeHeaderStacked]}
                  >
                    <Text style={[styles.modeLabel, { color: textPrimary }]}>
                      {t(MODE_LABEL_KEYS[mode])}
                    </Text>
                    <View style={styles.headerEnd}>
                      <Text
                        testID={`settings-field-count-${id}`}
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
                      {atCap ? null : (
                        // press-area: the add link beside the count, lifted to the minimum tap target by its slop
                        <PressTarget
                          testID={`settings-add-${id}`}
                          accessibilityRole="button"
                          accessibilityLabel={t('recording.addField')}
                          hitSlop={slopToMinTapTarget(typography.caption.lineHeight)}
                          onPress={() => handleAddField(mode, sport, key)}
                        >
                          <Text style={[styles.addText, { color: textPrimary }]}>
                            {t('recording.addField')}
                          </Text>
                        </PressTarget>
                      )}
                    </View>
                  </View>
                  <View testID={`data-fields-grid-${id}`} style={styles.grid}>
                    {selectedFields.map((field, index) => {
                      const borders = tileBorders(index, selectedFields.length, columns);
                      const cellStyle = [
                        styles.cell,
                        {
                          width: cellWidth,
                          borderRightWidth: borders.right ? stroke.hairline : 0,
                          borderBottomWidth: borders.bottom ? stroke.hairline : 0,
                          borderColor,
                        },
                      ];
                      const fieldLabel = t(`recording.fields.${field}`);
                      return (
                        <View key={field} style={cellStyle}>
                          {/* press-area: a tile of the grid, which opens its field choice */}
                          <PressTarget
                            testID={`settings-tile-${id}-${index}`}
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
                              testID={`settings-tile-remove-${id}-${index}`}
                              accessibilityRole="button"
                              accessibilityLabel={t('recording.removeField', { field: fieldLabel })}
                              hitSlop={slopToMinTapTarget(iconSize.md, iconSize.md)}
                              onPress={() => handleRemoveField(mode, sport, key, field)}
                              style={styles.removeButton}
                            >
                              <Icon name="close" size={iconSize.md} color={textSecondary} />
                            </PressTarget>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                </Card>
                {atCap ? (
                  <Text
                    testID={`settings-cap-${id}`}
                    style={[styles.capCaption, { color: textSecondary }]}
                  >
                    {t('recording.fieldsCapReached', { max: MAX_DATA_FIELDS })}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  section: { paddingHorizontal: spacing.md, marginBottom: spacing.lg },
  modeFrame: { marginBottom: spacing.sm },
  rowDescription: { ...typography.caption, marginTop: spacing.xxs },
  modeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: spacing.sm,
  },
  // At large text the count takes its own line under the heading, so the two never run together.
  modeHeaderStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: spacing.xxs,
  },
  modeLabel: { ...typography.bodyBold },
  headerEnd: { flexDirection: 'row', alignItems: 'baseline', flexShrink: 1 },
  fieldCount: { ...typography.caption, flexShrink: 1 },
  addText: { ...typography.captionBold, marginLeft: spacing.sm },
  // A note under the card, not a line inside it: the card's height is its heading and tiles only.
  capCaption: { ...typography.caption, marginTop: spacing.sm },
  instruction: { marginBottom: spacing.sm },
  tileOrderTitle: { ...typography.bodyBold },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { minHeight: minTapTarget, justifyContent: 'center' },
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

export const RecordingDataFieldsScreen = withScreenBoundary(
  RecordingDataFieldsScreenContent,
  'RecordingDataFields'
);
