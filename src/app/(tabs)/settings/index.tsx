import React, { useState, useEffect, useMemo, useRef } from 'react';
import { View, StyleSheet, Image, type ScrollViewInstance } from 'react-native';
import {
  canDrawProfilePhoto,
  NavRow,
  Row,
  RowGroup,
  ScreenSafeAreaView,
  ScreenScrollView,
  SectionTitle,
} from '@/shared/ui';
import { Stack as UiStack } from '@/shared/ui/Stack';
import { textStyle, Txt } from '@/shared/ui/Txt';
import { Icon } from '@/shared/ui/Icon';
import { logScreenRender } from '@/shared/debug/renderTimer';
import { useTabFirstFrame } from '@/shared/debug/tabSwitchTiming';
import { useScrollToTopOnReselect } from '@/shared/ui/tabReselect';
import { useTranslation } from 'react-i18next';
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
  useLastBackupTimestamp,
  useAutoBackupEnabled,
  useBackupPausedForKey,
  useNotificationPreferences,
  BackgroundJobsHeaderItem,
  RemoteLinkHeaderItem,
  ActivityHistoryRow,
  EditScreensRow,
  OfflineRow,
  RecordingPermissionSection,
  FooterSection,
  SupportSection,
  settingsStyles,
  useMapPreferences,
  mapsHubSubtitle,
  useDashboardPreferences,
  useGarminConnectorState,
  useExperimental,
  accountSubtitle,
  type GarminConnectorState,
  SettingsCard,
} from '@/features/settings';
import { useLanguageStore, languageLabel } from '@/shared/app/LanguageStore';
import { useThemePreferenceStore } from '@/shared/app/ThemeProvider';
import { useUnitPreference } from '@/shared/app/UnitPreferenceStore';
import { navigateTo } from '@/shared/app/navigation';
import { useRemoteLinkStatus } from '@/shared/app/remoteLinkStatus';
import { useOpenHistoryRangeFromLink } from '@/shared/app/historyRange';
import { SCREEN_HEADERS, headerTitleOf } from '@/shared/app/screenHeaders';
import { formatFileSize, formatFullDate } from '@/shared/format/format';
import { useAppStorageBytes } from '@/features/settings/hooks/useAppStorageBytes';
import { colors, darkColors, iconSize, layout, spacing, typography, sizes } from '@/theme';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { NameText } from '@/shared/ui/NameText';

interface AccountRowProps {
  athlete?: Athlete | undefined;
  authMethod: AuthMethod;
  profileImageError: boolean;
  onProfileImageError: () => void;
  isDark: boolean;
  garminState: GarminConnectorState | null;
}

function AccountRow({
  athlete,
  authMethod,
  profileImageError,
  onProfileImageError,
  isDark,
  garminState,
}: AccountRowProps) {
  const { t } = useTranslation();
  const hideDemoBanner = useAuthStore((state) => state.hideDemoBanner);
  const profileUrl = athlete?.profileMedium;

  // The sign-in beside the Garmin key's state, when a key was ever connected.
  const subtitle = accountSubtitle(
    {
      scheme: sourceFor({ authMethod })?.scheme ?? 'demo',
      demoBannerShown: !hideDemoBanner,
      garminState,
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
            <Icon
              name="account"
              size={iconSize.lg}
              color={isDark ? darkColors.textSecondary : colors.textSecondary}
            />
          )}
        </View>
        <View style={styles.accountInfo}>
          <NameText style={textStyle('bodyBold', 'primary', isDark)}>
            {athlete?.name || t('settings.account')}
          </NameText>
          {subtitle ? (
            <Txt style={[styles.accountBadge, isDark && settingsStyles.textSecondary]}>
              {subtitle}
            </Txt>
          ) : null}
        </View>
      </Row>
    </SettingsCard>
  );
}

/** The root-stack screens the hub opens. */
type SpokeRoute =
  | 'display-settings'
  | 'map-settings'
  | 'summary-card-settings'
  | 'athlete-thresholds'
  | 'recording-settings'
  | 'sensor-settings'
  | 'notification-settings'
  | 'detection-settings'
  | 'backup-settings'
  | 'linked-devices'
  | 'import-collection'
  | 'cache-settings';

interface SpokeRowProps {
  /** The root-stack route the row opens, which is also where its title comes from. */
  route: SpokeRoute;
  icon: React.ComponentProps<typeof NavRow>['icon'];
  subtitle?: string | undefined;
  testID: string;
}

/**
 * A hub row titled from the header of the screen it opens, so the row and the
 * screen cannot carry two names for one place.
 */
function SpokeRow({ route, icon, subtitle, testID }: SpokeRowProps) {
  const { t } = useTranslation();
  return (
    <NavRow
      icon={icon}
      title={headerTitleOf(SCREEN_HEADERS[route], t)}
      subtitle={subtitle}
      onPress={() => navigateTo(`/${route}`)}
      testID={testID}
    />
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
  // Garmin is experimental, so the account card names it only while its switch is on.
  const garminShown = useExperimental('garminUpdate');
  const garminState = useGarminConnectorState();

  // Subtitle: Backup. The spoke's main preference is the automatic backup
  // switch, so a date shows only while it is on. A manual run also writes the
  // date and would otherwise make a switched-off row read as running.
  const autoBackupEnabled = useAutoBackupEnabled();
  const lastBackupTimestamp = useLastBackupTimestamp();
  const backupPausedForKey = useBackupPausedForKey();
  // Undefined until the first focus read, so the row carries no subtitle rather than a wrong one.
  // A pause for the recovery key replaces the date, since a date would read as a backup that ran.
  const lastBackupText = backupPausedForKey
    ? t('backup.pausedForKey')
    : autoBackupEnabled === undefined || lastBackupTimestamp === undefined
      ? undefined
      : !autoBackupEnabled
        ? t('common.off')
        : lastBackupTimestamp
          ? formatFullDate(new Date(lastBackupTimestamp))
          : t('backup.lastBackupNever');

  // Linked devices is experimental, so its row shows only while its switch is on.
  const remoteLinkOn = useExperimental('remoteLink');
  const linkedCount = useRemoteLinkStatus((s) => s.linked);
  const linkedSubtitle =
    linkedCount === 0 ? t('remoteLink.none') : t('remoteLink.linkedCount', { count: linkedCount });

  // Subtitle: Cache
  const totalCacheSize = useAppStorageBytes();

  return (
    <ScreenSafeAreaView testID="settings-screen">
      <Stack.Screen
        options={{
          headerRight: () => (
            <UiStack row gap="xs">
              <RemoteLinkHeaderItem />
              <BackgroundJobsHeaderItem />
            </UiStack>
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
          garminState={garminShown ? garminState : null}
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
            <ActivityHistoryRow />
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
              testID="settings-nav-backup"
            />
            {remoteLinkOn ? (
              <SpokeRow
                route="linked-devices"
                icon="laptop"
                subtitle={linkedSubtitle}
                testID="settings-nav-linked-devices"
              />
            ) : null}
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
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: spacing.xxs,
  },
});

export default withScreenBoundary(SettingsScreenContent, 'Settings');
