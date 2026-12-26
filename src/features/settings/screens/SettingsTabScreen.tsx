import { useAppLock } from '@/shared/app/appLock';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { View, StyleSheet, Image, type ScrollViewInstance } from 'react-native';
import {
  canDrawProfilePhoto,
  Row,
  RowGroup,
  ScreenSafeAreaView,
  ScreenScrollView,
  SectionTitle,
} from '@/shared/ui';
import { TabHeaderActions } from '@/shared/ui/TabHeaderActions';
import { SpokeRow } from '@/features/settings/components/SpokeRow';
import { textStyle, Txt } from '@/shared/ui/Txt';
import { logScreenRender } from '@/shared/debug/renderTimer';
import { useTabFirstFrame } from '@/shared/debug/tabSwitchTiming';
import { useScrollToTopOnReselect } from '@/shared/ui/tabReselect';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { BackupRowDate } from '@/features/settings/lib/autobackup';
import type { FfiProvider } from 'veloqrs';
import { useTheme } from '@/shared/app';
import { useAthlete } from '@/shared/app/useAthlete';
import type { Athlete } from '@/types';
import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceFor, type AuthMethod } from '@/shared/app/source';
import { Stack } from 'expo-router';
import { useRouteSettings } from '@/features/routes';
import { useRecordingPreferences } from '@/features/recording';
import { useSensorStore } from '@/features/sensors';
import {
  useBackupRowDate,
  useAutoBackupEnabled,
  useBackupPausedForKey,
  useNotificationPreferences,
  RemoteLinkHeaderItem,
  ActivityHistoryRow,
  EditScreensRow,
  OfflineRow,
  RecordingPermissionSection,
  DeveloperSection,
  FooterSection,
  SupportSection,
  settingsStyles,
  useAppStorageBytes,
  useMapPreferences,
  mapsHubSubtitle,
  useDashboardPreferences,
  useAccountScreen,
  accountSubtitle,
  SettingsCard,
  AccountInitials,
  BackgroundJobsHeaderItem,
} from '@/features/settings';
import { useLanguageStore, languageLabel } from '@/shared/app/LanguageStore';
import { useThemePreferenceStore } from '@/shared/app/ThemeProvider';
import { useUnitPreference } from '@/shared/app/UnitPreferenceStore';
import { navigateTo } from '@/shared/app/navigation';
import { useRemoteLinkStatus } from '@/shared/app/remoteLinkStatus';
import { useHistoryRangeOffered, useOpenHistoryRangeFromLink } from '@/shared/app/historyRange';
import { formatFileSize, formatFullDate } from '@/shared/format/format';
import { colors, darkColors, iconSize, layout, spacing, sizes } from '@/theme';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { NameText } from '@/shared/ui/NameText';

/**
 * The Backup row's subtitle once it has a row date: the oldest copy among the
 * places set up, the word for a place set up with no copy, or the phone alone
 * when no place off it is set up.
 */
function backupRowText(t: TFunction, row: Exclude<BackupRowDate, { kind: 'unknown' }>): string {
  switch (row.kind) {
    case 'phoneOnly':
      return t('backup.onPhoneOnly');
    case 'never':
      return t('backup.lastBackupNever');
    default:
      return formatFullDate(new Date(row.at));
  }
}

interface AccountRowProps {
  athlete?: Athlete | undefined;
  authMethod: AuthMethod;
  profileImageError: boolean;
  onProfileImageError: () => void;
  isDark: boolean;
  providers: FfiProvider[] | undefined;
}

function AccountRow({
  athlete,
  authMethod,
  profileImageError,
  onProfileImageError,
  isDark,
  providers,
}: AccountRowProps) {
  const { t } = useTranslation();
  const hideDemoBanner = useAuthStore((state) => state.hideDemoBanner);
  const profileUrl = athlete?.profileMedium;

  const subtitle = accountSubtitle(
    {
      demo: (sourceFor({ authMethod })?.scheme ?? 'demo') === 'demo',
      demoBannerShown: !hideDemoBanner,
      providers,
    },
    t
  );

  return (
    <SettingsCard>
      <Row
        testID="settings-account-row"
        behaviour="navigate"
        accessibilityLabel={athlete?.name || t('settings.account')}
        onPress={() => navigateTo('/account')}
      >
        <View style={[styles.accountPhoto, isDark && styles.accountPhotoDark]}>
          {canDrawProfilePhoto(profileUrl, profileImageError) ? (
            <Image
              accessibilityIgnoresInvertColors
              source={{ uri: profileUrl }}
              style={StyleSheet.absoluteFill}
              resizeMode="cover"
              onError={onProfileImageError}
            />
          ) : (
            <AccountInitials name={athlete?.name} iconSize={iconSize.lg} />
          )}
        </View>
        <View style={styles.accountInfo}>
          <NameText style={textStyle('bodyBold', 'primary', isDark)}>
            {athlete?.name || t('settings.account')}
          </NameText>
          {subtitle ? (
            <Txt style={[styles.accountBadge, textStyle('caption', 'secondary', isDark)]}>
              {subtitle}
            </Txt>
          ) : null}
        </View>
      </Row>
    </SettingsCard>
  );
}

function SettingsScreenContent() {
  const perfEndRef = useRef<(() => void) | null>(null);
  perfEndRef.current = logScreenRender('SettingsScreen');
  useEffect(() => {
    perfEndRef.current?.();
  });

  useTabFirstFrame('/settings');
  useOpenHistoryRangeFromLink();
  const historyRangeOffered = useHistoryRangeOffered();
  const scrollRef = useRef<ScrollViewInstance>(null);
  useScrollToTopOnReselect('/settings', scrollRef);

  const { t } = useTranslation();
  const { isDark } = useTheme();

  const { data: athleteRow } = useAthlete();
  const athlete = athleteRow ?? undefined;
  const authMethod = useAuthStore((state) => state.authMethod);
  const [profileImageError, setProfileImageError] = useState(false);

  // Subtitle: Display
  const themePreference = useThemePreferenceStore((s) => s.preference);
  const unitPreference = useUnitPreference((s) => s.unitPreference);
  const language = useLanguageStore((s) => s.language);

  const currentLanguageLabel = languageLabel(language).label;

  const unitLabel =
    unitPreference === 'auto'
      ? t('settings.unitsAuto')
      : unitPreference === 'metric'
        ? t('settings.unitsMetric')
        : t('settings.unitsImperial');
  const displaySubtitle = useMemo(
    () =>
      [t(`settings.${themePreference}` as never), unitLabel, currentLanguageLabel]
        .filter(Boolean)
        .join(', '),
    [t, themePreference, unitLabel, currentLanguageLabel]
  );

  // Subtitle: Maps
  const {
    preferences: { defaultStyle, terrain3DMode },
  } = useMapPreferences();
  const mapsSubtitle = useMemo(
    () => mapsHubSubtitle(t, { defaultStyle, terrain3DMode }),
    [t, defaultStyle, terrain3DMode]
  );

  // Subtitle: Summary Card
  const summaryCardEnabled = useDashboardPreferences((s) => s.summaryCard.enabled);

  // Subtitle: Routes & sections
  const routeMatchingEnabled = useRouteSettings((s) => s.settings.enabled);
  const detectionSubtitle = useMemo(
    () => (routeMatchingEnabled ? t('common.on') : t('common.off')),
    [routeMatchingEnabled, t]
  );

  // Subtitle: Recording. GPS accuracy is the preference that decides what the
  // recorder captures, so it is the one worth previewing on the row.
  const gpsAccuracyMode = useRecordingPreferences((s) => s.gpsAccuracyMode);
  const recordingSubtitle = t(`recording.gpsModes.${gpsAccuracyMode}` as never);

  // Subtitle: Sensors
  const pairedSensorCount = useSensorStore((s) => s.knownSensors.length);
  const sensorsSubtitle =
    pairedSensorCount > 0
      ? t('sensors.pairedCount', { count: pairedSensorCount })
      : t('sensors.nonePairedShort');

  // Subtitle: Notifications
  const notificationsEnabled = useNotificationPreferences((s) => s.enabled);
  const { data: account } = useAccountScreen();

  // Subtitle: Backup. The spoke's main preference is the automatic backup
  // switch, so a date shows only while it is on. A manual run also writes the
  // date and would otherwise make a switched-off row read as running.
  const autoBackupEnabled = useAutoBackupEnabled();
  const backupRow = useBackupRowDate();
  const backupPausedForKey = useBackupPausedForKey();
  // Undefined until the first focus read, so the row carries no subtitle rather than a wrong one.
  // A pause for the recovery key replaces the date, since a date would read as a backup that ran.
  const lastBackupText = backupPausedForKey
    ? t('backup.pausedForKey')
    : autoBackupEnabled === undefined || backupRow === undefined || backupRow.kind === 'unknown'
      ? undefined
      : !autoBackupEnabled
        ? t('common.off')
        : backupRowText(t, backupRow);

  const linkedCount = useRemoteLinkStatus((s) => s.linked);
  const appLockOn = useAppLock((s) => s.on);
  const linkedSubtitle =
    linkedCount === 0 ? t('remoteLink.none') : t('remoteLink.linkedCount', { count: linkedCount });

  // Subtitle: Cache
  const totalCacheSize = useAppStorageBytes();

  return (
    <ScreenSafeAreaView testID="settings-screen">
      <Stack.Screen
        options={{
          headerRight: () => (
            <TabHeaderActions trailing={<BackgroundJobsHeaderItem />}>
              <RemoteLinkHeaderItem />
            </TabHeaderActions>
          ),
        }}
      />
      <ScreenScrollView
        ref={scrollRef}
        testID="settings-scrollview"
        contentContainerStyle={settingsStyles.scrollContent}
      >
        <OfflineRow />

        {/* Account */}
        <AccountRow
          athlete={athlete}
          authMethod={authMethod}
          profileImageError={profileImageError}
          onProfileImageError={() => setProfileImageError(true)}
          isDark={isDark}
          providers={account?.providers}
        />

        <RecordingPermissionSection />

        {/* Grouped by what the athlete is doing, not by which subsystem owns
              the screen: that is how the heatmap toggle came to sit under sync. */}
        <SectionTitle level="group" testID="settings-group-shows" style={settingsStyles.groupLabel}>
          {t('settings.groupShows', 'Appearance')}
        </SectionTitle>
        <SettingsCard>
          <RowGroup>
            <SpokeRow
              route="display-settings"
              icon="palette-outline"
              subtitle={displaySubtitle}
              testID="settings-nav-display"
            />
            <SpokeRow
              route="map-settings"
              icon="map"
              subtitle={mapsSubtitle}
              testID="settings-nav-maps"
            />
            <SpokeRow
              route="summary-card-settings"
              icon="card-text-outline"
              subtitle={summaryCardEnabled ? t('common.on') : t('common.off')}
              testID="settings-nav-summary-card"
            />
            <EditScreensRow />
          </RowGroup>
        </SettingsCard>

        <SectionTitle
          level="group"
          testID="settings-group-collects"
          style={settingsStyles.groupLabel}
        >
          {t('settings.groupCollects', 'Data & recording')}
        </SectionTitle>
        <SettingsCard>
          <RowGroup>
            {historyRangeOffered ? <ActivityHistoryRow /> : null}
            <SpokeRow
              route="athlete-thresholds"
              icon="speedometer"
              testID="settings-nav-thresholds"
            />
            <SpokeRow
              route="recording-settings"
              icon="record-circle-outline"
              subtitle={recordingSubtitle}
              testID="settings-nav-recording"
            />
            <SpokeRow
              route="sensor-settings"
              icon="bluetooth"
              subtitle={sensorsSubtitle}
              testID="settings-nav-sensors"
            />
            <SpokeRow
              route="notification-settings"
              icon="bell-outline"
              subtitle={notificationsEnabled ? t('common.on') : t('common.off')}
              testID="settings-nav-notifications"
            />
            <SpokeRow
              route="plan-settings"
              icon="calendar-check-outline"
              testID="settings-nav-plan"
            />
          </RowGroup>
        </SettingsCard>

        {/* Detection is a computation, but what the athlete manages on that
              screen is the catalogue it keeps, so it sits here. */}
        <SectionTitle level="group" testID="settings-group-keeps" style={settingsStyles.groupLabel}>
          {t('settings.groupKeeps', 'Library & backup')}
        </SectionTitle>
        <SettingsCard>
          <RowGroup>
            <SpokeRow
              route="detection-settings"
              icon="map-marker-path"
              subtitle={detectionSubtitle}
              testID="settings-nav-detection"
            />
            <SpokeRow
              route="backup-settings"
              icon="cloud-sync-outline"
              subtitle={lastBackupText}
              tone={backupPausedForKey ? 'danger' : undefined}
              testID="settings-nav-backup"
            />
            <SpokeRow
              route="linked-devices"
              icon="laptop"
              subtitle={linkedSubtitle}
              testID="settings-nav-linked-devices"
            />
            <SpokeRow
              route="app-lock-settings"
              icon="lock-outline"
              subtitle={appLockOn ? t('common.on') : t('common.off')}
              testID="settings-nav-app-lock"
            />
            <SpokeRow
              route="import-collection"
              icon="file-import-outline"
              testID="settings-nav-import-collection"
            />
            <SpokeRow
              route="cache-settings"
              icon="database-outline"
              subtitle={formatFileSize(totalCacheSize)}
              testID="settings-nav-cache"
            />
          </RowGroup>
        </SettingsCard>

        <SupportSection />

        <FooterSection />

        <DeveloperSection />
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  accountPhoto: {
    width: sizes.avatar,
    height: sizes.avatar,
    borderRadius: layout.borderRadiusFull,
    backgroundColor: colors.surfacePage,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  accountPhotoDark: {
    backgroundColor: darkColors.surfaceRaised,
  },
  accountInfo: {
    flex: 1,
  },
  accountBadge: {
    marginTop: spacing.xxs,
  },
});

export const SettingsTabScreen = withScreenBoundary(SettingsScreenContent, 'Settings');
