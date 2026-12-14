import React, { useState, memo } from 'react';
import { View, StyleSheet, Image } from 'react-native';
import { useTheme, useIsOnline } from '@/shared/app';
import { ChromeIcon } from '@/shared/ui/ChromeIcon';
import { RowDivider } from '@/shared/ui/RowGroup';
import { useQueryClient } from '@tanstack/react-query';
import { colors, darkColors, iconSize, layout, spacing, typography, sizes } from '@/theme';
import {
  getStoredCredentials,
  signOutKeepsLibraryOpen,
  useAuthStore,
} from '@/shared/app/AuthStore';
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
  const errorText = isDark ? darkColors.errorText : colors.errorText;
  const { t } = useTranslation();
  const isOnline = useIsOnline();
  const [profileImageError, setProfileImageError] = useState(false);
  const authMethod = useAuthStore((state) => state.authMethod);
  const grantedScopes = useUploadPermissionStore((s) => s.grantedScopes);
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

  // Plain "Sign out" - keep cached activities/GPS/sections, and the athlete
  // profile and sport settings with them, so re-login on the same account is
  // instant and works with no network. Only the credentials go. "Sign out and
  // clear data" is the path that takes the rest.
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
    // A files library never syncs and opens with no network, so its confirm
    // says the library stays and how to open it again, and nothing about a
    // connection.
    const signOutMessage =
      authMethod === 'files'
        ? t('alerts.signOutFilesMessage')
        : signOutKeepsLibraryOpen()
          ? t(
              authMethod === 'garmin'
                ? 'alerts.signOutKeepsLibraryGarminMessage'
                : 'alerts.signOutKeepsLibraryMessage'
            )
          : offlineConfirmMessage(
              t('alerts.signOutMessage'),
              t('alerts.disconnectOffline'),
              isOnline
            );
    confirmAction({
      title: t('alerts.signOutTitle'),
      message: signOutMessage,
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
      title: t('alerts.disconnectAndClearTitle', {
        defaultValue: 'Sign out and delete data?',
      }),
      message: offlineConfirmMessage(
        wipeConfirmMessage(t, libraryOrigin, ridesAtWipe()),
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
          label: t('alerts.disconnectAndClearConfirm', {
            defaultValue: 'Delete and sign out',
          }),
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
  const authBadge = source ? t(SCHEME_LABEL_KEY[source.scheme]) : '';

  /**
   * Parse OAuth scope string into display-friendly permission summary.
   * Input:  "ACTIVITY:WRITE,WELLNESS:READ,CALENDAR:READ,SETTINGS:READ"
   * Output: [{ label: "Activities", level: "Write" }, { label: "Wellness", level: "Read" }, ...]
   */
  const parseScopes = (scopes: string): { label: string; level: string }[] => {
    const categoryNames: Record<string, string> = {
      ACTIVITY: t('settings.activities', 'Activities'),
      WELLNESS: t('navigation.wellness', 'Wellness'),
      CALENDAR: t('navigation.training', 'Calendar'),
      SETTINGS: t('settings.title', 'Settings'),
      CHATS: t('settings.scopeChats', 'Chats'),
      LIBRARY: t('settings.scopeLibrary', 'Library'),
    };
    const map = new Map<string, Set<string>>();
    for (const s of scopes.split(',')) {
      const [cat, perm] = s.trim().split(':');
      if (!cat || !perm) continue;
      let perms = map.get(cat);
      if (!perms) {
        perms = new Set();
        map.set(cat, perms);
      }
      perms.add(perm.toUpperCase());
    }
    const result: { label: string; level: string }[] = [];
    for (const [cat, perms] of map) {
      const label = categoryNames[cat] ?? cat.charAt(0) + cat.slice(1).toLowerCase();
      // WRITE implies READ per intervals.icu spec
      const hasWrite = perms.has('WRITE');
      const level = hasWrite ? t('settings.scopeWrite', 'Write') : t('settings.scopeRead', 'Read');
      result.push({ label, level });
    }
    return result;
  };

  const isDemo = source?.id === 'demo';
  const isFiles = source?.id === 'files';
  const clearLabel = isFiles
    ? t('settings.deleteAllData', { defaultValue: 'Delete all data' })
    : t('settings.disconnectAndClearData', { defaultValue: 'Sign out and delete all data' });
  const signOutLabel = isDemo ? t('settings.leaveDemo') : t('settings.signOut');
  // The OAuth label already names intervals.icu, so only an API key session
  // carries the source beside its method.
  const accountLine =
    source != null && (source.id !== 'intervals' || source.scheme === 'oauth')
      ? authBadge
      : `intervals.icu · ${authBadge}`;
  const isOAuth = source?.can.scoped === true;
  const parsedScopes = isOAuth && grantedScopes ? parseScopes(grantedScopes) : [];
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
        <Txt style={[styles.profileEmail, isDark && settingsStyles.textSecondary]}>
          {accountLine}
        </Txt>
        {isOAuth && parsedScopes.length > 0 ? (
          <View style={styles.scopeContainer}>
            <Txt style={[styles.scopeTitle, isDark && settingsStyles.textSecondary]}>
              {t('settings.permissions', 'Permissions')}
            </Txt>
            <View style={styles.scopeRow}>
              {parsedScopes.map((s) => (
                <Txt key={s.label} role="caption" tone="secondary">
                  {s.label}: {s.level}
                </Txt>
              ))}
            </View>
          </View>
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
        <Txt style={[settingsStyles.actionRowText, isDark && settingsStyles.textLight]}>
          {t('settings.editProfile')}
        </Txt>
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
        <Txt style={[settingsStyles.actionRowText, isDark && settingsStyles.textLight]}>
          {signOutLabel}
        </Txt>
      </Row>

      {/* Destructive sign-out - wipes activities/GPS/sections too */}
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
            <Txt style={[settingsStyles.actionRowText, { color: errorText }]}>{clearLabel}</Txt>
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
  profileEmail: {
    ...typography.bodySmall,
    color: colors.textSecondary,
    marginTop: spacing.xxs,
  },
  scopeContainer: {
    marginTop: spacing.xs,
  },
  scopeTitle: {
    ...typography.caption,
    color: colors.textSecondary,
    marginBottom: spacing.xxs,
  },
  scopeRow: {
    gap: spacing.xxs,
  },
});
