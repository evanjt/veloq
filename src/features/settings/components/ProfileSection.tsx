import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { formatLocalDate } from '@/shared/time/localDay';
import { Button, Row, RowGroup, SectionTitle } from '@/shared/ui';
import { colors, darkColors, spacing, typography } from '@/theme';
import {
  FfiProfileField,
  FfiThresholdField,
  FfiThresholdSource,
  type FfiProfileFieldEntry,
  type FfiThresholdFigure,
} from 'veloqrs';
import { useProfileFields } from '../hooks/useProfileFields';
import { openThresholdEditor } from '../lib/thresholdEditorSheet';
import { profileSource, profileValue, readDaysEntry, readProfileEntry } from '../lib/profileEntry';
import type { ThresholdSaveOutcome } from '../lib/thresholdEditor';
import { settingsStyles } from './settingsStyles';
import { SettingsCard } from './SettingsCard';

interface ProfileSectionProps {
  /** The fitness and fatigue days figures the thresholds read carries. */
  days: FfiThresholdFigure[];
  setFigure: (
    sport: string,
    field: FfiThresholdField,
    value: number | null,
    effectiveFrom: string | null
  ) => Promise<void>;
}

const SPORT = 'profile';

/** The fitness and fatigue days figures, or null when the read carries neither. */
function daysOf(figures: FfiThresholdFigure[]) {
  const fitness = figures.find((f) => f.field === FfiThresholdField.FitnessDays);
  const fatigue = figures.find((f) => f.field === FfiThresholdField.FatigueDays);
  return fitness?.value != null && fatigue?.value != null ? { fitness, fatigue } : null;
}

/**
 * The athlete's name, sex and birth date, then the fitness and fatigue days, each
 * with where its value came from. A tap edits what the athlete sets; a clear
 * gives the sourced value back. The days are read-only while intervals.icu
 * serves them.
 */
export function ProfileSection({ days, setFigure }: ProfileSectionProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { fields, setField } = useProfileFields();
  const note = { color: isDark ? darkColors.textSecondary : colors.textSecondary };
  const today = formatLocalDate(new Date());
  const model = daysOf(days);

  const label = (field: FfiProfileField) =>
    field === FfiProfileField.Name
      ? t('thresholds.fields.name')
      : field === FfiProfileField.Sex
        ? t('thresholds.fields.sex')
        : t('thresholds.fields.birthDate');

  const save = async (entry: FfiProfileFieldEntry, text: string): Promise<ThresholdSaveOutcome> => {
    const read = readProfileEntry(entry, text, today);
    if (read.kind === 'invalid') {
      const reason = t(
        entry.field === FfiProfileField.Sex
          ? 'thresholds.invalidSex'
          : 'thresholds.invalidBirthDate'
      );
      return { saved: false, field: 'value', reason };
    }
    if (read.kind === 'unchanged') return { saved: true };
    try {
      await setField(entry.field, read.kind === 'set' ? read.value : null);
    } catch {
      return { saved: false, field: 'value', reason: t('thresholds.invalidProfile') };
    }
    return { saved: true };
  };

  const edit = (entry: FfiProfileFieldEntry) =>
    void openThresholdEditor({
      label: label(entry.field),
      unit: '',
      initial: entry.athleteValue ?? profileValue(entry) ?? '',
      hint:
        entry.field === FfiProfileField.Sex
          ? t('thresholds.sexHint')
          : entry.field === FfiProfileField.BirthDate
            ? t('thresholds.birthDateHint')
            : profileSource(t, entry),
      keyboardType: entry.field === FfiProfileField.Name ? 'default' : 'numbers-and-punctuation',
      save: (text) => save(entry, text),
    });

  const saveDays = async (text: string): Promise<ThresholdSaveOutcome> => {
    const read = readDaysEntry(text);
    if (read === null) return { saved: false, field: 'value', reason: t('thresholds.invalidDays') };
    try {
      await setFigure(SPORT, FfiThresholdField.FitnessDays, read.fitness, null);
      await setFigure(SPORT, FfiThresholdField.FatigueDays, read.fatigue, null);
    } catch {
      return { saved: false, field: 'value', reason: t('thresholds.invalidDays') };
    }
    return { saved: true };
  };

  const modelText = model ? `${model.fitness.value}, ${model.fatigue.value}` : '';
  const modelServed = model?.fitness.source === FfiThresholdSource.IntervalsIcu;
  const modelSource = !model
    ? ''
    : modelServed
      ? t('thresholds.profileSource.intervals')
      : model.fitness.source === FfiThresholdSource.Athlete
        ? t('thresholds.source.athlete')
        : t('thresholds.zoneSource.default');
  const modelLabel = t('thresholds.fields.model');

  return (
    <>
      <SectionTitle
        level="group"
        testID="threshold-group-profile-fields"
        style={settingsStyles.groupLabel}
      >
        {t('thresholds.profileHeading')}
      </SectionTitle>
      <SettingsCard>
        <RowGroup inset="none">
          {(fields ?? []).map((entry) => {
            const testID = `profile-${FfiProfileField[entry.field]}`;
            const name = label(entry.field);
            const value = profileValue(entry) ?? t('thresholds.notSet');
            const source = profileSource(t, entry);
            return (
              <Row
                key={entry.field}
                testID={testID}
                behaviour="navigate"
                onPress={() => edit(entry)}
                accessibilityLabel={[name, value, source].join(', ')}
                value={value}
                valueTestID={`${testID}-value`}
                accessory={
                  entry.athleteValue != null ? (
                    <Button
                      testID={`${testID}-clear`}
                      label={t('thresholds.clear')}
                      variant="ghost"
                      size="sm"
                      onPress={() => void save(entry, '')}
                    />
                  ) : undefined
                }
              >
                <View style={styles.rowText}>
                  <Text style={styles.rowLabel}>{name}</Text>
                  <Text style={[styles.caption, note]} testID={`${testID}-source`}>
                    {source}
                  </Text>
                </View>
              </Row>
            );
          })}
          {model ? (
            <Row
              testID="profile-model"
              {...(modelServed
                ? {}
                : {
                    behaviour: 'navigate' as const,
                    accessibilityLabel: [modelLabel, modelText, modelSource].join(', '),
                    onPress: () =>
                      void openThresholdEditor({
                        label: modelLabel,
                        unit: t('thresholds.days'),
                        initial: modelText,
                        hint: t('thresholds.daysHint'),
                        keyboardType: 'numbers-and-punctuation',
                        save: (text) => saveDays(text),
                      }),
                  })}
              value={modelText}
              valueTestID="profile-model-value"
            >
              <View style={styles.rowText}>
                <Text style={styles.rowLabel}>{modelLabel}</Text>
                <Text style={[styles.caption, note]} testID="profile-model-source">
                  {modelSource}
                </Text>
              </View>
            </Row>
          ) : null}
        </RowGroup>
      </SettingsCard>
    </>
  );
}

const styles = StyleSheet.create({
  rowText: { flex: 1, minWidth: 0 },
  rowLabel: typography.bodySmallBold,
  caption: { ...typography.caption, marginTop: spacing.xs },
});
