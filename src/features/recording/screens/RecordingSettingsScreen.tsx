import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { RowDivider, ScreenSafeAreaView, SectionTitle, SwitchRow, NavRow } from '@/shared/ui';
import { ToggleButton } from '@/shared/ui/Button';
import { NOTICE_LONG_MS, showNotice } from '@/shared/ui/Notice';
import { useTranslation } from 'react-i18next';
import { settings } from 'veloqrs';
import { useTheme } from '@/shared/app';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { colors, darkColors, spacing, typography } from '@/theme';
import { SettingsCard, SettingsScreen, settingsStyles } from '@/features/settings';
import { navigateTo } from '@/shared/app/navigation';
import { useCanWriteBack } from '@/shared/app/source/writeBack';
import {
  fieldsForMode,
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
import { getSetting, setSetting } from '@/shared/storage';
import { showWhileStoring } from '@/shared/storage/showWhileStoring';
import { RecordingFineTuning } from '../components/RecordingFineTuning';

const GPS_MODES: GpsAccuracyMode[] = ['high', 'balanced', 'batterySaver'];

/** The engine builds a strength upload's description from this row, and leaves the summary out only for "0". */
const STRENGTH_SUMMARY_KEY = 'veloq-strength-summary';

/** The rest between sets, in seconds, a new workout takes; zero is none. */
const STRENGTH_SET_REST_KEY = 'veloq-strength-set-rest';

export function RecordingSettingsScreen() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  const dataFields = useRecordingPreferences((s) => s.dataFields);
  const recordedActivityTypes = useRecordingPreferences((s) => s.recordedActivityTypes);
  const gpsAccuracyMode = useRecordingPreferences((s) => s.gpsAccuracyMode);
  const keepAwakeEnabled = useRecordingPreferences((s) => s.keepAwakeEnabled);
  const autoPauseEnabled = useRecordingPreferences((s) => s.autoPauseEnabled);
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
  const handleToggleKeepAwake = useCallback((value: boolean) => {
    useRecordingPreferences.getState().setKeepAwake(value);
  }, []);
  const handleToggleAutoPause = useCallback((value: boolean) => {
    useRecordingPreferences.getState().setAutoPause(value);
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

        <SettingsCard padding="none">
          <RecordingFineTuning />
        </SettingsCard>
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  rowLabel: { ...typography.body, flex: 1 },
  rowDescription: { ...typography.caption, marginTop: spacing.xxs },
  gpsModeRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginTop: spacing.sm,
    marginBottom: spacing.sm,
  },
  gpsModeChip: { flex: 1 },
  setRestRow: { flexWrap: 'wrap' },
});
