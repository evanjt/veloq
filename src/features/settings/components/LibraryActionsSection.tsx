import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme, useIsOnline } from '@/shared/app';
import { ChromeIcon } from '@/shared/ui/ChromeIcon';
import { RowDivider } from '@/shared/ui/RowGroup';
import { colors, darkColors, iconSize } from '@/theme';
import { signOutSources, useAuthStore } from '@/shared/app/AuthStore';
import { sourceFor, type AuthMethod } from '@/shared/app/source';
import { wipeConfirmMessage } from '@/shared/storage';
import { offPhonePlacesHoldingBackups } from '@/features/settings/lib/autobackup/backupLedger';
import { backupKey } from '@/features/settings/lib/backup/backupKey';
import { useLibraryOrigin } from '@/shared/app/source/useLibraryOrigin';
import { useTranslation } from 'react-i18next';
import { FfiSourceKind, settings } from 'veloqrs';
import { router } from 'expo-router';
import { settingsStyles } from './settingsStyles';
import { Row } from '@/shared/ui/Row';
import { Txt } from '@/shared/ui/Txt';
import { offlineConfirmMessage } from '../lib/offlineConfirmCopy';
import { useAccountScreen } from '../hooks/useAccountScreen';
import { connectedSourceNames, sourceNames, withRemovalEffects } from '../lib/sourceRemoval';
import { useExportRecordBackup } from '../hooks/useBackup';
import { useEndSession } from '../hooks/useEndSession';
import { chooseAction, confirmAction } from '@/shared/ui/dialog';
import { Icon } from '@/shared/ui/Icon';
import { SettingsCard } from './SettingsCard';

/**
 * Sign out and Delete library, in a card of their own after the sources, each with a line
 * saying what it keeps or deletes. A demo has its own row, in DemoLeaveSection. `asMethod` draws
 * the card as a session of that method would, for the gallery, which runs in a demo library.
 */
export function LibraryActionsSection({ asMethod }: { asMethod?: AuthMethod } = {}) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const isOnline = useIsOnline();
  const storedMethod = useAuthStore((state) => state.authMethod);
  const authMethod = asMethod ?? storedMethod;
  const { data: accountData } = useAccountScreen();
  const libraryOrigin = useLibraryOrigin();
  const { exportRecordBackup } = useExportRecordBackup();
  const finishLogout = useEndSession();

  if (sourceFor({ authMethod })?.id === 'demo') return null;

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
  // is the path that takes the rest. A demo has its own row, in DemoLeaveSection.
  const handleLogout = () => {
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
    settings.getLibraryState()?.rides ?? {
      returning: 0,
      fromGarmin: 0,
      fromHealthStore: 0,
      recorded: 0,
      forGood: 0,
      imported: 0,
    };

  // A sealed copy the athlete never proved they hold is the one case where the
  // wipe can leave them with nothing to open it: the phone forgets the key, and
  // the backup elsewhere needs it. Then the confirm leads with the key, in place
  // of the backup, which would only seal another copy under that same key. An
  // unreadable entry counts as not typed back, so the key is offered.
  const handleLogoutAndClearData = async (afterExport = false) => {
    const typedBack = await backupKey.recoveryTypedBack().catch(() => false);
    // Read before the wipe forgets the stamps that name each place.
    const saved = offPhonePlacesHoldingBackups();
    const keyFirst = !typedBack && (afterExport || saved.length > 0);
    const deleteAction = {
      label: t('alerts.disconnectAndClearConfirm'),
      destructive: true,
      onPress: () => {
        finishLogout(true);
      },
    };
    chooseAction({
      title: t('alerts.disconnectAndClearTitle'),
      message: offlineConfirmMessage(
        wipeConfirmMessage(t, libraryOrigin, ridesAtWipe(), connectedSourceNames(t), saved),
        t('alerts.disconnectOffline'),
        isOnline
      ),
      cancelLabel: t('common.cancel'),
      actions: keyFirst
        ? [
            {
              label: t('alerts.disconnectAndClearShowKey'),
              onPress: () => {
                router.push('/recovery-key');
              },
            },
            deleteAction,
          ]
        : [
            {
              label: t('alerts.disconnectAndClearBackUpFirst'),
              onPress: () => {
                void backUpFirst();
              },
            },
            deleteAction,
          ],
    });
  };

  // The record export, then the same confirm again once its file has been
  // offered. A failed export reports itself and leaves the choice there; one
  // still writing offers its file when it ends.
  const backUpFirst = async () => {
    if ((await exportRecordBackup('encrypted')) === 'complete') void handleLogoutAndClearData(true);
  };

  const sourcesLine = (accountData?.providers ?? [])
    .map((provider) => t(provider.labelKey as never))
    .join(', ');
  const phoneOnly =
    (accountData?.providers ?? []).length > 0 &&
    (accountData?.providers ?? []).every((provider) => provider.kind === FfiSourceKind.Phone);
  const clearLabel = t('settings.deleteLibrary');
  const signOutLabel = t('settings.signOut');

  return (
    <SettingsCard testID="settings-library-actions">
      {/* Keeps the library. In a files library it leaves the files session. */}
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
        <View style={styles.text}>
          <Txt>{signOutLabel}</Txt>
          <Txt role="bodySmall" tone="secondary" testID="settings-logout-subtitle">
            {t('settings.signOutKeeps')}
          </Txt>
        </View>
      </Row>

      {/* Deletes the library, every source with it, and signs out */}
      <RowDivider />
      <Row
        testID="settings-logout-clear-button"
        behaviour="act"
        onPress={() => void handleLogoutAndClearData()}
        accessibilityLabel={clearLabel}
      >
        <ChromeIcon name="delete" size={iconSize.lg} color={colors.errorText} />
        <View style={styles.text}>
          <Txt tone="danger">{clearLabel}</Txt>
          <Txt role="bodySmall" tone="secondary" testID="settings-logout-clear-subtitle">
            {sourcesLine && !phoneOnly
              ? t('settings.deleteLibraryDeletes', { sources: sourcesLine })
              : t('settings.deleteLibraryDeletesAll')}
          </Txt>
        </View>
      </Row>
    </SettingsCard>
  );
}

const styles = StyleSheet.create({
  text: settingsStyles.actionRowFill,
});
