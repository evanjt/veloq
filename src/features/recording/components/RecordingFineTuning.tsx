import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { CollapsibleSection, Row, RowDivider, SectionTitle } from '@/shared/ui';
import { Stepper, type StepperScale } from '@/shared/ui/Stepper';
import { useMetricSystem, useTheme } from '@/shared/app';
import {
  KM_TO_MI,
  MPS_TO_KPH,
  formatSpeed,
  M_TO_FT,
  formatElevation,
} from '@/shared/format/format';
import { colors, darkColors, spacing, typography } from '@/theme';
import {
  ACCURACY_REJECT_BOUNDS_M,
  AUTO_PAUSE_DURATION_BOUNDS_MS,
  AUTO_PAUSE_THRESHOLD_BOUNDS_KMH,
  fineTuningChanged,
  useRecordingPreferences,
} from '../stores/RecordingPreferencesStore';
import { formatAutoPauseDelay } from '../lib/autoPauseDelay';
import { DEFAULT_AUTO_PAUSE_KMH, type SportCategory } from '../lib/sportCategoryDetector';

/** The stepper steps a whole unit of the athlete's own system, over a value stored in metres. */
const ACCURACY_SCALE: Record<'metric' | 'imperial', StepperScale> = {
  metric: { perStored: 1, step: 5 },
  imperial: { perStored: M_TO_FT, step: 15 },
};

/** Each stepper steps a whole unit of the athlete's own system, over a value stored in km/h. */
const THRESHOLD_SCALE: Record<'metric' | 'imperial', StepperScale> = {
  metric: { perStored: 1, step: 0.5 },
  imperial: { perStored: KM_TO_MI, step: 0.5 },
};
const DELAY_SCALE: StepperScale = { perStored: 1, step: 500 };

const SPORT_THRESHOLDS: {
  key: SportCategory;
  labelKey: string;
  fallback: string;
}[] = [
  { key: 'cycling', labelKey: 'recording.categories.cycling', fallback: 'Cycling' },
  { key: 'running', labelKey: 'recording.categories.running', fallback: 'Running' },
  {
    key: 'walking',
    labelKey: 'recording.settingsAutoPauseWalkingAndOther',
    fallback: 'Walking and other sports',
  },
];

/** The steppers mount only once the athlete opens the row, so a closed page stays short. */
export function RecordingFineTuning() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  const accuracyRejectThreshold = useRecordingPreferences((s) => s.accuracyRejectThreshold);
  const autoPauseEnabled = useRecordingPreferences((s) => s.autoPauseEnabled);
  const autoPauseThresholds = useRecordingPreferences((s) => s.autoPauseThresholds);
  const autoPauseDurationMs = useRecordingPreferences((s) => s.autoPauseDurationMs);
  const [expanded, setExpanded] = useState(false);

  const handleSetAccuracyFilter = useCallback((metres: number) => {
    useRecordingPreferences.getState().setAccuracyRejectThreshold(metres);
  }, []);
  const handleSetAutoPauseDelay = useCallback((ms: number) => {
    useRecordingPreferences.getState().setAutoPauseDuration(ms);
  }, []);
  const handleSetThreshold = useCallback((sport: SportCategory, kmh: number) => {
    useRecordingPreferences.getState().setAutoPauseThreshold(sport, kmh);
  }, []);

  const formatAccuracy = useCallback(
    (metres: number) => formatElevation(metres, isMetric),
    [isMetric]
  );
  const formatDelay = useCallback(
    (ms: number) => formatAutoPauseDelay(ms, t('units.seconds')),
    [t]
  );
  const formatThreshold = useCallback(
    (kmh: number) => formatSpeed(kmh / MPS_TO_KPH, isMetric),
    [isMetric]
  );
  const unitSystem = isMetric ? 'metric' : 'imperial';

  const changed = fineTuningChanged({
    accuracyRejectThreshold,
    autoPauseDurationMs,
    autoPauseThresholds,
  });

  return (
    <CollapsibleSection
      title={t('recording.fineTuning', 'Fine-tuning')}
      value={
        changed
          ? t('recording.fineTuningChanged', 'Changed')
          : t('recording.fineTuningDefault', 'Default')
      }
      expanded={expanded}
      onToggle={setExpanded}
      testID="settings-fine-tuning"
    >
      <View style={styles.body}>
        <Row inset="none">
          <View style={styles.labelBlock}>
            <Text style={[styles.rowLabel, { color: textPrimary }]}>
              {t('recording.accuracyFilter', 'Accuracy filter')}
            </Text>
            <Text style={[styles.rowDescription, { color: textSecondary }]}>
              {t(
                'recording.accuracyFilterDescription',
                'Discard GPS points less accurate than this.'
              )}
            </Text>
          </View>
          <Stepper
            compact
            testID="settings-accuracy-filter"
            accessibilityLabel={t('recording.accuracyFilter', 'Accuracy filter')}
            decrementLabel={t('recording.accuracyFilterDecrease')}
            incrementLabel={t('recording.accuracyFilterIncrease')}
            value={accuracyRejectThreshold}
            {...ACCURACY_REJECT_BOUNDS_M}
            scale={ACCURACY_SCALE[unitSystem]}
            format={formatAccuracy}
            onChange={handleSetAccuracyFilter}
          />
        </Row>

        {autoPauseEnabled ? (
          <View>
            <RowDivider inset="none" />
            <Row inset="none">
              <Text style={[styles.rowLabel, { color: textPrimary }]}>
                {t('recording.autoPauseDelay', 'Auto-pause delay')}
              </Text>
              <Stepper
                compact
                testID="settings-auto-pause-delay"
                accessibilityLabel={t('recording.autoPauseDelay', 'Auto-pause delay')}
                decrementLabel={t('recording.autoPauseDelayDecrease')}
                incrementLabel={t('recording.autoPauseDelayIncrease')}
                value={autoPauseDurationMs}
                {...AUTO_PAUSE_DURATION_BOUNDS_MS}
                scale={DELAY_SCALE}
                format={formatDelay}
                onChange={handleSetAutoPauseDelay}
              />
            </Row>
            <RowDivider inset="none" />
            <SectionTitle
              level="group"
              inset={false}
              testID="recording-speed-threshold"
              style={styles.thresholdTitle}
            >
              {t('recording.settingsAutoPauseThreshold')}
            </SectionTitle>
            {SPORT_THRESHOLDS.map((sport, index) => {
              const value = autoPauseThresholds[sport.key] ?? DEFAULT_AUTO_PAUSE_KMH[sport.key];
              const sportLabel = t(sport.labelKey, sport.fallback);
              return (
                <React.Fragment key={sport.key}>
                  {index > 0 ? <RowDivider inset="none" /> : null}
                  <Row inset="none" testID={`settings-threshold-${sport.key}`}>
                    <Text style={[styles.rowLabel, { color: textPrimary }]}>{sportLabel}</Text>
                    <Stepper
                      compact
                      testID={`settings-threshold-${sport.key}`}
                      accessibilityLabel={sportLabel}
                      decrementLabel={t('recording.speedThresholdDecrease', {
                        sport: sportLabel,
                      })}
                      incrementLabel={t('recording.speedThresholdIncrease', {
                        sport: sportLabel,
                      })}
                      value={value}
                      {...AUTO_PAUSE_THRESHOLD_BOUNDS_KMH}
                      scale={THRESHOLD_SCALE[unitSystem]}
                      format={formatThreshold}
                      onChange={(kmh) => handleSetThreshold(sport.key, kmh)}
                    />
                  </Row>
                </React.Fragment>
              );
            })}
          </View>
        ) : null}
      </View>
    </CollapsibleSection>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  labelBlock: { flex: 1, marginRight: spacing.md },
  rowLabel: { ...typography.body, flex: 1 },
  rowDescription: { ...typography.caption, marginTop: spacing.xxs },
  thresholdTitle: { marginTop: spacing.md },
});
