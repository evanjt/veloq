import React, { useState, memo } from 'react';
import { View, StyleSheet, Image } from 'react-native';
import { useTheme, useIsOnline } from '@/shared/app';
import { ChromeIcon } from '@/shared/ui/ChromeIcon';
import { RowDivider } from '@/shared/ui/RowGroup';
import { useQueryClient } from '@tanstack/react-query';
import { colors, darkColors, iconSize, layout, spacing, typography, sizes } from '@/theme';
import { getStoredCredentials, signOutSources, useAuthStore } from '@/shared/app/AuthStore';
import { SCHEME_LABEL_KEY, sourceFor } from '@/shared/app/source';
import { useUploadPermissionStore } from '@/features/recording/light';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import { wipeConfirmMessage } from '@/shared/storage';
import { useLibraryOrigin } from '@/shared/app/source/useLibraryOrigin';
import { endSession } from '@/features/auth';
import { useTranslation } from 'react-i18next';
import { settings } from 'veloqrs';
import { settingsStyles } from './settingsStyles';
import { Row } from '@/shared/ui/Row';
import { Txt } from '@/shared/ui/Txt';
import { ExternalLinkRow } from '@/shared/ui/ExternalLinkRow';
import { offlineConfirmMessage } from '../lib/offlineConfirmCopy';
import { useAccountScreen } from '../hooks/useAccountScreen';
import { connectedSourceNames, sourceNames, withRemovalEffects } from '../lib/sourceRemoval';
import { useExportRecordBackup } from '../hooks/useBackup';
import { chooseAction, confirmAction, inform } from '@/shared/ui/dialog';
import { Icon } from '@/shared/ui/Icon';
import type { Athlete } from '@/types';
import { SettingsCard } from './SettingsCard';
import { AccountInitials } from './AccountInitials';
import { navigateTo } from '@/shared/app/navigation';

interface ProfileAccountSectionProps {
  athlete?: Athlete | undefined;
}

function ProfileAccountSectionComponent({ athlete }: ProfileAccountSectionProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const isOnline = useIsOnline();
  const [profileImageError, setProfileImageError] = useState(false);
  const authMethod = useAuthStore((state) => state.authMethod);
  const { data: accountData } = useAccountScreen();
  const libraryOrigin = useLibraryOrigin();

  // Logout logic (moved from AccountSection)
  const queryClient = useQueryClient();
  const resetSyncDateRange = useSyncDateRange((s) => s.reset);
  const { exportRecordBackup } = useExportRecordBackup();

  const finishLogout = async (clearAll: boolean) => {
    try {
      await endSession(
        {
          queryClient,
          resetSyncDateRange,
          resetUploadPermission: () => useUploadPermissionStore.getState().reset(),
        },
        clearAll
      );
    } catch {
      inform({ title: t('alerts.disconnectFailedTitle'), message: t('alerts.failedToDisconnect') });
    }
  };

  // A files library signs out of no source and opens with no network, so its
  // confirm says the library stays and how to open it again. Any other session
  // removes the source it signed in through, so the confirm names that source,
  // the ones that stay and how its rides are held.
  const signOutMessage = (): string => {
    const sources = signOutSources();
    if (!sources) return t('alerts.signOutFilesMessage');
    const name = sourceNames(t, [sources.own]);
    const message =
      sources.others.length > 0
        ? t('alerts.signOutKeepsLibraryMessage', { name, others: sourceNames(t, sources.others) })
        : offlineConfirmMessage(
            t('alerts.signOutMessage', { name }),
            t('alerts.disconnectOffline'),
            isOnline
          );
    return withRemovalEffects(t, sources.own, message);
  };

  // Plain "Sign out" - keep cached activities/GPS/sections, and the athlete
  // profile and sport settings with them, so re-login on the same account is
  // instant and works with no network. Only the credentials go. "Delete library"
  // is the path that takes the rest.
  const handleLogout = () => {
    // A demo holds no credentials and needs no connection to start again, so
    // its confirm says only that the sample library closes.
    if (authMethod === 'demo') {
      confirmAction({
        title: t('alerts.leaveDemoTitle'),
        message: t('alerts.leaveDemoMessage'),
        confirmLabel: t('alerts.leaveDemoConfirm'),
        cancelLabel: t('common.cancel'),
        destructive: true,
        onConfirm: () => {
          finishLogout(false);
        },
      });
      return;
    }
    confirmAction({
      title: t('alerts.signOutTitle'),
      message: signOutMessage(),
      confirmLabel: t('alerts.signOut'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: () => {
        finishLogout(false);
      },
    });
  };

  // Destructive option - wipe everything. For switching to a different
  // account, freeing storage, or starting clean. The message lists what comes
  // back at the next sign-in and what is deleted for good, from the wipe's own
  // inventory read against the library's sources, and the athlete can take a
  // backup before accepting.
  // The counts are read as the confirm opens, so they match the library the
  // wipe is about to delete. A closed engine holds no library, so it counts none.
  const ridesAtWipe = () =>
    settings.getLibraryState()?.rides ?? { returning: 0, forGood: 0, imported: 0 };

  const handleLogoutAndClearData = () => {
    chooseAction({
      title: t('alerts.disconnectAndClearTitle'),
      message: offlineConfirmMessage(
        wipeConfirmMessage(t, libraryOrigin, ridesAtWipe(), connectedSourceNames(t)),
        t('alerts.disconnectOffline'),
        isOnline
      ),
      cancelLabel: t('common.cancel'),
      actions: [
        {
          label: t('alerts.disconnectAndClearBackUpFirst'),
          onPress: () => {
            void backUpFirst();
          },
        },
        {
          label: t('alerts.disconnectAndClearConfirm'),
          destructive: true,
          onPress: () => {
            finishLogout(true);
          },
        },
      ],
    });
  };

  // The record export, then the same confirm again once its file has been
  // offered. A failed export reports itself and leaves the choice there; one
  // still writing offers its file when it ends.
  const backUpFirst = async () => {
    if ((await exportRecordBackup('encrypted')) === 'complete') handleLogoutAndClearData();
  };

  const profileUrl = athlete?.profileMedium;
  const hasValidProfileUrl =
    profileUrl && typeof profileUrl === 'string' && profileUrl.startsWith('http');

  const source = sourceFor({ authMethod });

  const isDemo = source?.id === 'demo';
  const clearLabel = t('settings.deleteLibrary');
  const signOutLabel = isDemo ? t('settings.leaveDemo') : t('settings.signOut');
  // A demo has no accounts of its own, so it is named for what it is. Any
  // other library is named by the providers feeding it, in the engine's order.
  const sourcesLine = isDemo
    ? t(SCHEME_LABEL_KEY.demo)
    : (accountData?.providers ?? []).map((provider) => t(provider.labelKey as never)).join(' · ');
  const profile = (
    <>
      <View style={[styles.profilePhoto, isDark && styles.profilePhotoDark]}>
        {hasValidProfileUrl && !profileImageError ? (
          <Image
            accessibilityIgnoresInvertColors
            source={{ uri: profileUrl }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
            onError={() => setProfileImageError(true)}
          />
        ) : (
          <AccountInitials name={athlete?.name} iconSize={iconSize.xl} />
        )}
      </View>
      <View style={styles.profileInfo}>
        <Txt role="bodyBold">{athlete?.name || t('settings.athleteFallback', 'Athlete')}</Txt>
        {sourcesLine ? (
          <Txt tone="secondary" style={styles.profileSources} testID="settings-profile-sources">
            {sourcesLine}
          </Txt>
        ) : null}
      </View>
    </>
  );

  return (
    <SettingsCard testID="settings-profile-section">
      {/* Profile row: the athlete's page at the source, which a source without pages has none of. */}
      {!source?.links ? (
        <Row>{profile}</Row>
      ) : (
        <ExternalLinkRow
          url={source.links.athletePage(getStoredCredentials().athleteId ?? '')}
          label={athlete?.name || t('settings.athleteFallback', 'Athlete')}
        >
          {profile}
        </ExternalLinkRow>
      )}

      <RowDivider />
      <Row
        testID="settings-edit-profile-button"
        behaviour="navigate"
        onPress={() => navigateTo('/athlete-thresholds')}
        accessibilityLabel={t('settings.editProfile')}
      >
        <Txt style={settingsStyles.actionRowFill}>{t('settings.editProfile')}</Txt>
      </Row>

      {/* Logout row - keeps the library. In a files library it leaves the files session. */}
      <RowDivider />
      <Row
        testID="settings-logout-button"
        behaviour="act"
        onPress={handleLogout}
        accessibilityLabel={signOutLabel}
      >
        <Icon
          name="logout"
          size={iconSize.lg}
          color={isDark ? darkColors.textSecondary : colors.textSecondary}
        />
        <Txt style={settingsStyles.actionRowFill}>{signOutLabel}</Txt>
      </Row>

      {/* Deletes the library, every source with it, and signs out */}
      {!isDemo && (
        <>
          <RowDivider />
          <Row
            testID="settings-logout-clear-button"
            behaviour="act"
            onPress={handleLogoutAndClearData}
            accessibilityLabel={clearLabel}
          >
            <ChromeIcon name="delete" size={iconSize.lg} color={colors.errorText} />
            <Txt tone="danger" style={settingsStyles.actionRowFill}>
              {clearLabel}
            </Txt>
          </Row>
        </>
      )}
    </SettingsCard>
  );
}

// Memoize to prevent re-renders when parent re-renders
export const ProfileAccountSection = memo(ProfileAccountSectionComponent);

const styles = StyleSheet.create({
  profilePhoto: {
    width: sizes.avatarLg,
    height: sizes.avatarLg,
    borderRadius: layout.borderRadiusFull,
    backgroundColor: colors.surfacePage,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  profilePhotoDark: {
    backgroundColor: darkColors.surfaceRaised,
  },
  profileInfo: {
    flex: 1,
  },
  profileSources: {
    ...typography.bodySmall,
    marginTop: spacing.xxs,
  },
});
