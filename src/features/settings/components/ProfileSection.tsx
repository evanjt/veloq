import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useMetricSystem, useTheme } from '@/shared/app';
import { Row, RowGroup, SectionTitle } from '@/shared/ui';
import { colors, darkColors, spacing, typography } from '@/theme';
import { FfiProfileField, FfiThresholdField, type FfiThresholdFigure } from 'veloqrs';
import { useProfileFields } from '../hooks/useProfileFields';
import { profileSource, profileValue } from '../lib/profileEntry';
import { figureOtherLines, figureSource, profileOtherLines } from '../lib/thresholdEditor';
import { FigureRow } from './FigureRow';
import { OtherSourceLines } from './OtherSourceLines';
import { settingsStyles } from './settingsStyles';
import { SettingsCard } from './SettingsCard';

interface ProfileSectionProps {
  /** The athlete's weight and resting heart rate, which hold for every sport. */
  figures: FfiThresholdFigure[];
  /** The fitness and fatigue days figures the thresholds read carries. */
  days: FfiThresholdFigure[];
}

/** The fitness and fatigue days figures, or null when the read carries neither. */
function daysOf(figures: FfiThresholdFigure[]) {
  const fitness = figures.find((f) => f.field === FfiThresholdField.FitnessDays);
  const fatigue = figures.find((f) => f.field === FfiThresholdField.FatigueDays);
  return fitness?.value != null && fatigue?.value != null ? { fitness, fatigue } : null;
}

/**
 * The athlete's name, sex, birth date, weight and resting heart rate, then the
 * fitness and fatigue days. Each is a plain row with the value its first source
 * gives and that source's name, and one line under it for every other source's
 * value. A field no source gives shows no value and no source.
 */
export function ProfileSection({ figures, days }: ProfileSectionProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const { fields } = useProfileFields();
  const note = { color: isDark ? darkColors.textSecondary : colors.textSecondary };
  const model = daysOf(days);

  const label = (field: FfiProfileField) =>
    field === FfiProfileField.Name
      ? t('thresholds.fields.name')
      : field === FfiProfileField.Sex
        ? t('thresholds.fields.sex')
        : t('thresholds.fields.birthDate');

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
          {figures.map((figure) => (
            <FigureRow key={figure.field} sport="profile" figure={figure} />
          ))}
          {(fields ?? []).map((entry) => {
            const testID = `profile-${FfiProfileField[entry.field]}`;
            const source = profileSource(t, entry);
            return (
              <Row
                key={entry.field}
                testID={testID}
                value={profileValue(entry) ?? undefined}
                valueTestID={`${testID}-value`}
              >
                <View style={styles.rowText}>
                  <Text style={styles.rowLabel}>{label(entry.field)}</Text>
                  {source ? (
                    <Text style={[styles.caption, note]} testID={`${testID}-source`}>
                      {source}
                    </Text>
                  ) : null}
                  <OtherSourceLines lines={profileOtherLines(t, entry)} testID={testID} />
                </View>
              </Row>
            );
          })}
          {model ? (
            <Row
              testID="profile-model"
              value={`${model.fitness.value}, ${model.fatigue.value}`}
              valueTestID="profile-model-value"
            >
              <View style={styles.rowText}>
                <Text style={styles.rowLabel}>{t('thresholds.fields.model')}</Text>
                <Text style={[styles.caption, note]} testID="profile-model-source">
                  {figureSource(t, model.fitness)}
                </Text>
                <OtherSourceLines
                  lines={figureOtherLines(t, model.fitness, isMetric)}
                  testID="profile-model"
                />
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
