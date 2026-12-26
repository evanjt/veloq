import React, { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { router } from 'expo-router';

import { NavRow } from '@/shared/ui';
import { confirmAction, inform } from '@/shared/ui/dialog';
import { formatFullDate } from '@/shared/format/format';
import {
  backupKey,
  type RecoveryStatus,
  type ShownRecoveryKey,
} from '@/features/settings/lib/backup/backupKey';

/** The notice for a write the keychain refused. The athlete's typed answers are kept. */
export function informKeyNotStored(t: TFunction): void {
  inform({
    title: t('backup.recoveryKeyNotStoredTitle'),
    message: t('backup.recoveryKeyNotStoredMessage'),
  });
}

/**
 * The destructive confirm behind Change, used by the recovery key screen. Once
 * the device agrees and the new key is made, `onChanged` receives it, so the
 * screen shows the key the phone now holds. A key the keychain refuses is
 * announced, and the screen keeps the key it held.
 */
export function useConfirmChangeRecoveryKey(
  onChanged: (key: ShownRecoveryKey) => void
): () => void {
  const { t } = useTranslation();
  return useCallback(() => {
    confirmAction({
      title: t('backup.recoveryKeyChangeTitle'),
      message: t('backup.recoveryKeyChangeMessage'),
      confirmLabel: t('backup.recoveryKeyChange'),
      cancelLabel: t('common.cancel'),
      onConfirm: async () => {
        let key: ShownRecoveryKey | null;
        try {
          key = await backupKey.changeRecoveryKey();
        } catch {
          informKeyNotStored(t);
          return;
        }
        if (key) onChanged(key);
      },
    });
  }, [t, onChanged]);
}

/**
 * The recovery key as the key owner holds it: Not saved, or Saved on its date.
 * One target opens the key screen, where the key is shown and changed. The
 * status is read once by the screen that also leads with it, so the row and
 * that lead agree.
 */
export function RecoveryKeyRow({ status }: { status: RecoveryStatus | null }) {
  const { t } = useTranslation();

  const state = status?.saved
    ? [
        t('backup.recoveryKeySavedOn', { date: formatFullDate(status.savedOn) }),
        ...(status.madeOn
          ? [t('backup.recoveryKeyMadeOn', { date: formatFullDate(status.madeOn) })]
          : []),
      ].join(' · ')
    : t('backup.recoveryKeyNotSaved');

  return (
    <NavRow
      testID="backup-recovery-key"
      icon="key-outline"
      title={t('backup.sectionRecoveryKey')}
      subtitle={state}
      onPress={() => router.push('/recovery-key')}
    />
  );
}
