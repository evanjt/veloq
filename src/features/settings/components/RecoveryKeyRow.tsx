import React, { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { router } from 'expo-router';

import { NavRow } from '@/shared/ui';
import { confirmAction } from '@/shared/ui/dialog';
import { formatFullDate } from '@/shared/format/format';
import { backupKey, type RecoveryStatus } from '@/features/settings/lib/backup/backupKey';

/**
 * The destructive confirm behind Change, shared by the row and the recovery
 * key screen, so both ask the same question and make the same new key.
 */
export function useConfirmChangeRecoveryKey(): () => void {
  const { t } = useTranslation();
  return useCallback(() => {
    confirmAction({
      title: t('backup.recoveryKeyChangeTitle'),
      message: t('backup.recoveryKeyChangeMessage'),
      confirmLabel: t('backup.recoveryKeyChange'),
      cancelLabel: t('common.cancel'),
      onConfirm: async () => {
        await backupKey.changeRecoveryKey();
      },
    });
  }, [t]);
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
    ? t('backup.recoveryKeySavedOn', { date: formatFullDate(status.savedOn) })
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
