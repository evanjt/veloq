import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { Row, RowDivider, ScreenSafeAreaView, SectionTitle, SwitchRow, NavRow } from '@/shared/ui';
import { ToggleButton } from '@/shared/ui/Button';
import { Stepper, type StepperScale } from '@/shared/ui/Stepper';
import { NOTICE_LONG_MS, showNotice } from '@/shared/ui/Notice';
import { useTranslation } from 'react-i18next';
import { settings } from 'veloqrs';
import { useTheme, useMetricSystem } from '@/shared/app';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import {
  KM_TO_MI,
  MPS_TO_KPH,
  formatSpeed,
  M_TO_FT,
  formatElevation,
} from '@/shared/format/format';
import { colors, darkColors, spacing, typography } from '@/theme';
import { SettingsCard, SettingsScreen, settingsStyles } from '@/features/settings';
import { navigateTo } from '@/shared/app/navigation';
import { useCanWriteBack } from '@/shared/app/source/writeBack';
import {
  ACCURACY_REJECT_BOUNDS_M,
  AUTO_PAUSE_DURATION_BOUNDS_MS,
  AUTO_PAUSE_THRESHOLD_BOUNDS_KMH,
  fieldsForMode,
  formatAutoPauseDelay,
  latestSportInMode,
  MAX_DATA_FIELDS,
  restClock,
  restOptions,
  UploadPermissionNotice,
  useRecordingPreferences,
  useSuppliedMetrics,
  type GpsAccuracyMode,
} from '@/features/recording';
import { SCREEN_HEADERS, headerTitleOf } from '@/shared/app/screenHeaders';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { getSetting, setSetting } from '@/shared/storage';
import { showWhileStoring } from '@/shared/storage/showWhileStoring';
import { DEFAULT_AUTO_PAUSE_KMH, type SportCategory } from '@/features/recording/light';

const GPS_MODES: GpsAccuracyMode[] = ['high', 'balanced', 'batterySaver'];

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

/** The engine builds a strength upload's description from this row, and leaves the summary out only for "0". */
const STRENGTH_SUMMARY_KEY = 'veloq-strength-summary';

/** The rest between sets, in seconds, a new workout takes; zero is none. */
const STRENGTH_SET_REST_KEY = 'veloq-strength-set-rest';

function RecordingSettingsScreenContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  const dataFields = useRecordingPreferences((s) => s.dataFields);
  const recordedActivityTypes = useRecordingPreferences((s) => s.recordedActivityTypes);
  const gpsAccuracyMode = useRecordingPreferences((s) => s.gpsAccuracyMode);
  const accuracyRejectThreshold = useRecordingPreferences((s) => s.accuracyRejectThreshold);
  const keepAwakeEnabled = useRecordingPreferences((s) => s.keepAwakeEnabled);
  const autoPauseEnabled = useRecordingPreferences((s) => s.autoPauseEnabled);
  const autoPauseThresholds = useRecordingPreferences((s) => s.autoPauseThresholds);
  const autoPauseDurationMs = useRecordingPreferences((s) => s.autoPauseDurationMs);
  const autoUploadEnabled = useRecordingPreferences((s) => s.autoUploadEnabled);
  const canUpload = useCanWriteBack();

  const readSettings = useEngineRead(['settings']);
  const equipment = useMemo(() => readSettings(() => settings.getEquipmentSetup()), [readSettings]);
  const hasEquipment =
    !!equipment && equipment.bars.length + equipment.plates.length + equipment.fixed.length > 0;
  const [strengthSummary, setStrengthSummary] = useState(true);
  const [setRest, setSetRest] = useState(0);

  useEffect(() => {
    let live = true;
    void getSetting(STRENGTH_SUMMARY_KEY).then((stored) => {
      if (live) setStrengthSummary(stored !== '0');
    });
    void getSetting(STRENGTH_SET_REST_KEY).then((stored) => {
      if (live) setSetRest(Number(stored) || 0);
    });
    return () => {
      live = false;
    };
  }, []);

  const handleSelectGpsMode = useCallback((mode: GpsAccuracyMode) => {
    useRecordingPreferences.getState().setGpsAccuracyMode(mode);
  }, []);
  const handleSetAccuracyFilter = useCallback((metres: number) => {
    useRecordingPreferences.getState().setAccuracyRejectThreshold(metres);
  }, []);
  const handleToggleKeepAwake = useCallback((value: boolean) => {
    useRecordingPreferences.getState().setKeepAwake(value);
  }, []);
  const handleToggleAutoPause = useCallback((value: boolean) => {
    useRecordingPreferences.getState().setAutoPause(value);
  }, []);
  const handleSetAutoPauseDelay = useCallback((ms: number) => {
    useRecordingPreferences.getState().setAutoPauseDuration(ms);
  }, []);
  const handleSetThreshold = useCallback((sport: SportCategory, kmh: number) => {
    useRecordingPreferences.getState().setAutoPauseThreshold(sport, kmh);
  }, []);
  const handleToggleAutoUpload = useCallback(
    async (value: boolean) => {
      if (await useRecordingPreferences.getState().setAutoUpload(value)) return;
      showNotice({ message: t('recording.autoUploadNotSaved'), duration: NOTICE_LONG_MS });
    },
    [t]
  );
  const handleToggleStrengthSummary = useCallback((value: boolean) => {
    void showWhileStoring(
      () => setStrengthSummary(value),
      () => setSetting(STRENGTH_SUMMARY_KEY, value ? '1' : '0'),
      () => setStrengthSummary(!value)
    );
  }, []);

  const handleSelectSetRest = useCallback(
    (secs: number) => {
      void showWhileStoring(
        () => setSetRest(secs),
        () => setSetting(STRENGTH_SET_REST_KEY, String(secs)),
        () => setSetRest(setRest)
      );
    },
    [setRest]
  );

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

  const suppliedMetrics = useSuppliedMetrics();
  const gpsSport = latestSportInMode('gps', recordedActivityTypes);
  const gpsFieldCount = fieldsForMode(dataFields, 'gps', gpsSport, suppliedMetrics).length;
  const fieldsSummary = gpsSport
    ? t('recording.fieldsSelectedFor', {
        selected: gpsFieldCount,
        max: MAX_DATA_FIELDS,
        sport: t(`activityTypes.${gpsSport}` as never, gpsSport) as string,
      })
    : t('recording.fieldsSelectedInMode', {
        mode: t('recording.fieldModeGps'),
        selected: gpsFieldCount,
        max: MAX_DATA_FIELDS,
      });

  return (
    <ScreenSafeAreaView testID="recording-settings-screen">
      <SettingsScreen>
        <SectionTitle level="group" style={settingsStyles.groupLabel} testID="recording-group-gps">
          {t('recording.settingsGps')}
        </SectionTitle>
        <SettingsCard padding="md">
          <NavRow
            inset="none"
            testID="settings-data-fields-link"
            icon="view-grid-outline"
            title={headerTitleOf(SCREEN_HEADERS['recording-data-fields'], t)}
            subtitle={fieldsSummary}
            onPress={() => navigateTo('/recording-data-fields')}
          />
          <RowDivider inset="none" />
          <Text style={[styles.rowLabel, { color: textPrimary }]}>
            {t('recording.gpsMode', 'GPS accuracy')}
          </Text>
          <Text style={[styles.rowDescription, { color: textSecondary }]}>
            {t(
              'recording.gpsModeDescription',
              'Higher accuracy records more points and uses more battery.'
            )}
          </Text>
          <View style={styles.gpsModeRow}>
            {GPS_MODES.map((mode) => (
              <ToggleButton
                key={mode}
                testID={`settings-gps-mode-${mode}`}
                style={styles.gpsModeChip}
                label={t(`recording.gpsModes.${mode}`)}
                selected={gpsAccuracyMode === mode}
                onPress={() => handleSelectGpsMode(mode)}
              />
            ))}
          </View>

          <RowDivider inset="none" />
          <Row inset="none">
            <View style={styles.switchLabelBlock}>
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

          <RowDivider inset="none" />
          <SwitchRow
            inset="none"
            title={t('recording.keepAwake', 'Keep screen awake')}
            description={t(
              'recording.keepAwakeDescription',
              'Prevent the screen from sleeping during recording.'
            )}
            value={keepAwakeEnabled}
            onValueChange={handleToggleKeepAwake}
            testID="settings-keep-awake"
          />
        </SettingsCard>

        <SectionTitle
          level="group"
          style={settingsStyles.groupLabel}
          testID="recording-group-auto-pause"
        >
          {t('recording.settingsAutoPause')}
        </SectionTitle>
        <SettingsCard padding="md">
          <SwitchRow
            inset="none"
            title={t('recording.settingsAutoPause')}
            value={autoPauseEnabled}
            onValueChange={handleToggleAutoPause}
            testID="settings-auto-pause"
          />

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
        </SettingsCard>

        <SectionTitle
          level="group"
          style={settingsStyles.groupLabel}
          testID="recording-group-strength"
        >
          {t('strength.equipment.group')}
        </SectionTitle>
        <SettingsCard padding="md">
          <NavRow
            inset="none"
            testID="settings-equipment-link"
            icon="dumbbell"
            title={headerTitleOf(SCREEN_HEADERS['strength-equipment'], t)}
            subtitle={t(hasEquipment ? 'strength.equipment.on' : 'strength.equipment.off')}
            onPress={() => navigateTo('/strength-equipment')}
          />
          <RowDivider inset="none" />
          <Text style={[styles.rowLabel, { color: textPrimary }]}>
            {t('strength.restBetweenSets')}
          </Text>
          <View style={[styles.gpsModeRow, styles.setRestRow]}>
            {restOptions(setRest).map((secs) => (
              <ToggleButton
                key={secs}
                testID={`settings-set-rest-${secs}`}
                label={secs === 0 ? t('strength.recorder.restOff') : restClock(secs)}
                selected={setRest === secs}
                onPress={() => handleSelectSetRest(secs)}
              />
            ))}
          </View>
        </SettingsCard>

        {canUpload ? (
          <>
            <SectionTitle
              level="group"
              style={settingsStyles.groupLabel}
              testID="recording-group-upload"
            >
              {t('recording.settingsUpload')}
            </SectionTitle>
            <SettingsCard testID="settings-upload-card" padding="md">
              <SwitchRow
                inset="none"
                title={t('recording.autoUpload', 'Auto-upload')}
                description={t(
                  'recording.autoUploadDescription',
                  'Uploads recordings to intervals.icu when you save them. When off, they stay on this device until you upload them.'
                )}
                value={autoUploadEnabled}
                onValueChange={handleToggleAutoUpload}
                testID="settings-auto-upload"
              />
              <RowDivider inset="none" />
              <SwitchRow
                inset="none"
                title={t('recording.strengthSummary', 'Strength summary')}
                description={t(
                  'recording.strengthSummaryDescription',
                  'Adds the exercises, sets, reps and weights of a strength session to its description on intervals.icu.'
                )}
                value={strengthSummary}
                onValueChange={handleToggleStrengthSummary}
                testID="settings-strength-summary"
              />
              <UploadPermissionNotice />
            </SettingsCard>
          </>
        ) : null}
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  rowLabel: { ...typography.body, flex: 1 },
  switchLabelBlock: { flex: 1, marginRight: spacing.md },
  rowDescription: { ...typography.caption, marginTop: spacing.xxs },
  gpsModeRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginTop: spacing.sm,
    marginBottom: spacing.sm,
  },
  gpsModeChip: { flex: 1 },
  setRestRow: { flexWrap: 'wrap' },
  thresholdTitle: { marginTop: spacing.md },
});

export default withScreenBoundary(RecordingSettingsScreenContent, 'RecordingSettings');
