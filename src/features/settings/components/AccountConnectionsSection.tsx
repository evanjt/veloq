import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTheme } from '@/shared/app';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceFor } from '@/shared/app/source';
import { colors, darkColors, spacing, typography } from '@/theme';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import { RowDivider } from '@/shared/ui/RowGroup';
import { setLoginEntrySection } from '@/shared/app/loginEntrySection';
import { useOAuthLogin } from '@/features/auth';
import { InlineNotice, NavRow } from '@/shared/ui';
import { navigateTo } from '@/shared/app/navigation';
import { useGarminConnectorState } from '../hooks/useGarminConnectorState';
import { useGarminAccountShown } from '../lib/experimental';
import { SettingsCard } from './SettingsCard';

function FilesConnections({ garminShown }: { garminShown: boolean }) {
  const { t } = useTranslation();
  const exitFilesMode = useAuthStore((s) => s.exitFilesMode);
  const [oauthError, setOAuthError] = useState<string | null>(null);
  const { handleOAuthLogin, isLoading: oauthLoading } = useOAuthLogin({ setError: setOAuthError });

  return (
    <SettingsCard>
      {oauthError ? (
        <InlineNotice
          testID="settings-connect-error"
          tone="error"
          icon="alert-circle-outline"
          title={oauthError}
        />
      ) : null}
      <NavRow
        icon="source-branch"
        title={t('sources.title')}
        subtitle={t('sources.rowSubtitle')}
        onPress={() => navigateTo('/sources')}
        testID="settings-nav-sources"
      />
      <RowDivider />
      <NavRow
        icon="chart-timeline-variant"
        title={t('filesSource.connectIntervals')}
        subtitle={t('filesSource.connectHint')}
        onPress={() => void handleOAuthLogin()}
        disabled={oauthLoading}
        testID="settings-connect-intervals"
      />
      {garminShown ? (
        <>
          <RowDivider />
          <NavRow
            icon="watch"
            title={t('filesSource.connectGarmin')}
            onPress={() => {
              setLoginEntrySection('garmin');
              void exitFilesMode();
            }}
            testID="settings-connect-garmin"
          />
        </>
      ) : null}
    </SettingsCard>
  );
}

/**
 * The accounts beside the intervals.icu sign-in: the Garmin connector, and in a
 * demo the switch that hides the demo banner, with the connector behind the Garmin switch.
 * A library filled from files has no account, so it offers the ways to add one.
 * Connect intervals.icu signs in from the row and keeps the library; Connect Garmin
 * leaves the files source for the sign-in screen with the Garmin key field open.
 */
export function AccountConnectionsSection() {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const hideDemoBanner = useAuthStore((s) => s.hideDemoBanner);
  const setHideDemoBanner = useAuthStore((s) => s.setHideDemoBanner);
  const garminState = useGarminConnectorState();
  const garminShown = useGarminAccountShown();
  const authMethod = useAuthStore((s) => s.authMethod);
  if (sourceFor({ authMethod })?.id === 'files')
    return <FilesConnections garminShown={garminShown} />;

  return (
    <SettingsCard>
      {!isDemoMode ? (
        <NavRow
          icon="source-branch"
          title={t('sources.title')}
          subtitle={t('sources.rowSubtitle')}
          onPress={() => navigateTo('/sources')}
          testID="settings-nav-sources"
        />
      ) : null}
      {!isDemoMode && garminShown ? <RowDivider /> : null}
      {isDemoMode ? (
        <>
          <SwitchRow
            title={t('settings.hideDemoBanner')}
            description={t('settings.hideDemoBannerHint')}
            value={hideDemoBanner}
            onValueChange={setHideDemoBanner}
            testID="hide-demo-banner-switch"
          />
          <View style={styles.demoContent}>
            <Text style={[styles.demoText, isDark ? styles.demoTextDark : null]}>
              {t('attribution.demoData')}
            </Text>
          </View>
          {garminShown ? <RowDivider /> : null}
        </>
      ) : null}

      {garminShown ? (
        <NavRow
          icon="watch"
          title={t('garmin.title')}
          subtitle={garminState === 'keyNeeded' ? t('garmin.keyNeeded') : t('garmin.rowSubtitle')}
          onPress={() => navigateTo('/garmin-connector')}
          testID="settings-nav-garmin"
        />
      ) : null}
    </SettingsCard>
  );
}

const styles = StyleSheet.create({
  demoContent: {
    padding: spacing.md,
  },
  demoText: {
    ...typography.bodyCompact,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  demoTextDark: {
    color: darkColors.textSecondary,
  },
});
