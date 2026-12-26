import { useState, useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import {
  cancelRecordBackup,
  exportRecordBackup,
  hasPendingRecordExport,
  pendingRecordExportSettled,
  resumePendingRecordExport,
  unreadableOriginalsOfLastExport,
  type DatabaseRestoreResult,
  type ExportForm,
  type RecordExportOutcome,
} from '@/features/settings/lib/backup/backup';
import type { UnreadableOriginal } from '@/features/settings/lib/unreadableOriginals';
import { importBackupFile } from '@/features/settings/lib/backup/importBackupFile';
import {
  RESTORE_REFUSAL_KEYS,
  restoreRefusal,
} from '@/features/settings/lib/backup/restoreRefusal';
import type { ShareAnchor } from '@/shared/native/shareFile';
import { isPickerCopy } from '@/shared/storage/cacheFiles';
import { engineErrorTag } from '@/shared/native/engineError';
import { inform } from '@/shared/ui/dialog';
import { RecoveryKeyNotSavedError } from '@/features/settings/lib/backup/backupSeal';
import { openRecoverySetupStep } from '@/features/settings/lib/backup/recoverySetup';

/** `anchor` is the control the export starts from, which the share sheet points at on iPad. */
export function useExportRecordBackup(anchor?: ShareAnchor) {
  const [exporting, setExporting] = useState(false);
  const [stillRunning, setStillRunning] = useState(false);
  // The athlete stopped the last export. Kept until the next one starts.
  const [cancelled, setCancelled] = useState(false);
  // The rides the last finished export left an original out for, because it failed its check.
  const [unreadableOriginals, setUnreadableOriginals] = useState<readonly UnreadableOriginal[]>([]);
  const running = useRef(false);
  const waiting = useRef(false);
  const live = useRef(true);
  const { t } = useTranslation();

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  /** A stop the athlete asked for wrote nothing, so it is said in place and not alerted. */
  const reportFailure = useCallback(
    (err: unknown) => {
      setStillRunning(false);
      if (engineErrorTag(err) === 'Cancelled') {
        if (live.current) setCancelled(true);
        return;
      }
      // An export waits on the recovery key like a backup, and is not a failure.
      if (err instanceof RecoveryKeyNotSavedError) {
        void openRecoverySetupStep();
        return;
      }
      inform({ title: t('backup.notSavedTitle'), message: t('backup.exportError') });
    },
    [t]
  );

  const settle = useCallback(
    async function take(outcome: RecordExportOutcome): Promise<void> {
      if (outcome === 'still-running') {
        if (!live.current) return;
        setStillRunning(true);
        // A screen that was left does not take the file: the one that comes
        // back does, on mount.
        if (!waiting.current) {
          waiting.current = true;
          void pendingRecordExportSettled().then(async () => {
            waiting.current = false;
            if (!live.current) return;
            try {
              await take(await resumePendingRecordExport(anchor));
            } catch (err) {
              reportFailure(err);
            }
          });
        }
      } else if (live.current && outcome === 'complete') {
        setStillRunning(false);
        setUnreadableOriginals(unreadableOriginalsOfLastExport());
      }
    },
    [anchor, reportFailure]
  );

  useEffect(() => {
    if (!hasPendingRecordExport()) return;
    resumePendingRecordExport(anchor).then(settle, reportFailure);
  }, [anchor, settle, reportFailure]);

  /**
   * Answers what became of the export: `busy` when one was already running,
   * `cancelled` when the athlete stopped it, `failed` once the failure has
   * been reported.
   */
  const doExport = useCallback(
    async (form: ExportForm): Promise<RecordExportOutcome | 'busy' | 'cancelled' | 'failed'> => {
      if (running.current) return 'busy';
      running.current = true;
      setExporting(true);
      setCancelled(false);
      setUnreadableOriginals([]);
      try {
        const outcome = await exportRecordBackup(form, anchor);
        // Busy names the owed export, the only one that can be going, so the athlete knows which.
        if (outcome === 'busy') {
          const owed = form === 'encrypted' ? 'decrypted' : 'encrypted';
          inform({
            title: t('backup.exportBusyTitle'),
            message: t('backup.exportBusy', {
              form: t(owed === 'encrypted' ? 'backup.exportEncrypted' : 'backup.exportDecrypted'),
            }),
          });
        }
        await settle(outcome);
        return outcome;
      } catch (err) {
        reportFailure(err);
        return engineErrorTag(err) === 'Cancelled' ? 'cancelled' : 'failed';
      } finally {
        running.current = false;
        if (live.current) setExporting(false);
      }
    },
    [anchor, settle, reportFailure, t]
  );

  // The outcome arrives as the run's own rejection, on whichever wait holds it.
  const cancel = useCallback(() => {
    cancelRecordBackup();
  }, []);

  return {
    exportRecordBackup: doExport,
    cancel,
    cancelled,
    exporting,
    stillRunning,
    unreadableOriginals,
  };
}

/**
 * Import a backup file via document picker.
 * Auto-detects the record archive and supported legacy formats.
 */
export function useImportDatabaseBackup() {
  const [importing, setImporting] = useState(false);
  const { t } = useTranslation();

  const doImport = useCallback(async (): Promise<DatabaseRestoreResult | null> => {
    if (importing) return null;
    setImporting(true);
    // The picker's copy of the chosen file, deleted once the import settles.
    let pickedCopy: string | null = null;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        // A record zip, and the older `.veloq` and `.veloqdb` files, which no
        // platform types, so they come through as plain bytes.
        type: ['application/zip', 'application/octet-stream'],
        copyToCacheDirectory: true,
      });

      if (result.canceled || !result.assets?.length) {
        return null;
      }

      const asset = result.assets[0];
      if (!asset) return null;
      const fileUri = asset.uri;
      if (isPickerCopy(fileUri)) pickedCopy = fileUri;
      const fileName = asset.name ?? '';

      return await importBackupFile(fileUri, fileName, t);
    } catch (error) {
      inform({
        title: t('backup.notRestoredTitle'),
        message: t(RESTORE_REFUSAL_KEYS[restoreRefusal(error)]),
      });
      // empty-on-error: the failure is the alert on the line above; null tells the caller the
      // import did not complete.
      return null;
    } finally {
      if (pickedCopy)
        await FileSystem.deleteAsync(pickedCopy, { idempotent: true }).catch(() => {});
      setImporting(false);
    }
  }, [importing, t]);

  return { importDatabaseBackup: doImport, importing };
}
