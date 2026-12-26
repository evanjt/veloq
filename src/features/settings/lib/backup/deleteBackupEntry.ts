/**
 * Delete one listed backup the athlete chose, after a confirm. Any entry that
 * is not sealed is offered this, and only on a carrier that can delete: a plain
 * record zip an earlier release left, or a snapshot `isUnattributedSnapshot`
 * names, which the clean-up after a sign-in leaves alone. Nothing here deletes
 * without the athlete's word.
 */

import type { TFunction } from 'i18next';

import { confirmAction, inform } from '@/shared/ui/dialog';

import type { BackupEntry, RestoreSource } from '../autobackup/backends';
import { describeBackupFailure } from './backupFailure';
import { isSealedBackupName } from './backupFileKind';
import { isUnattributedSnapshot } from './backupEntryLabel';
import { carrierName } from './restorePoints';

/** The delete handler for a row, or undefined when the row offers no delete. */
export function deleteActionFor(
  backend: RestoreSource,
  entry: BackupEntry,
  t: TFunction,
  onDeleted: () => void
): (() => void) | undefined {
  const remove = backend.deleteBackup?.bind(backend);
  if (!remove || isSealedBackupName(entry.id)) return undefined;
  const message = isUnattributedSnapshot(entry)
    ? t('backup.deleteEntryMessage', { place: carrierName(t, backend.id) })
    : t('backup.deletePlainEntryMessage', { place: carrierName(t, backend.id) });
  return () =>
    confirmAction({
      title: t('backup.deleteEntryTitle'),
      message,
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
