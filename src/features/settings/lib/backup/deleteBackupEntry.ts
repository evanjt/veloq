/**
 * Delete one listed backup the athlete chose, after a confirm. Only an entry
 * that `isUnattributedSnapshot` names is offered this, and only on a carrier
 * that can delete; the clean-up after a sign-in leaves such an entry alone.
 */

import type { TFunction } from 'i18next';

import { confirmAction, inform } from '@/shared/ui/dialog';

import type { BackupEntry, RestoreSource } from '../autobackup/backends';
import { describeBackupFailure } from './backupFailure';
import { isUnattributedSnapshot } from './backupEntryLabel';

/** The delete handler for a row, or undefined when the row offers no delete. */
export function deleteActionFor(
  backend: RestoreSource,
  entry: BackupEntry,
  t: TFunction,
  onDeleted: () => void
): (() => void) | undefined {
  const remove = backend.deleteBackup?.bind(backend);
  if (!remove || !isUnattributedSnapshot(entry)) return undefined;
  return () =>
    confirmAction({
      title: t('backup.deleteEntryTitle'),
      message: t('backup.deleteEntryMessage', { place: backend.name }),
      confirmLabel: t('backup.deleteEntryConfirm'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: async () => {
        try {
          await remove(entry.id);
          onDeleted();
        } catch (error) {
          const described = describeBackupFailure(error);
          inform({
            title: t('backup.deleteEntryFailedTitle'),
            message: described.kind === 'key' ? t(described.key) : described.message,
          });
        }
      },
    });
}
