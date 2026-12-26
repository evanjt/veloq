import { Platform } from 'react-native';
import type { TFunction } from 'i18next';
import { failureMessageKeyFor, type BackupRunResult } from '@/features/settings/lib/autobackup';
import { carrierName } from '@/features/settings/lib/backup/restorePoints';

interface BackupRunStatus {
  tone: 'error' | 'success';
  spoken: (string | null)[];
  saved: string[] | null;
  carriers: { id: string; state: 'failed' | 'owed'; lines: string[] }[];
  error: string | null;
}

/**
 * What the last Back Up Now left to say: where it was saved, each carrier it
 * did not reach, or the error. One announcement for the lot, assertive when
 * any part of it failed.
 */
export function describeBackupRun(
  t: TFunction,
  result: 'success' | 'error' | null,
  error: string | null,
  run: BackupRunResult | null,
  destinations: { webdav: string; folder: string; googleDrive: string; sharedFolder: boolean }
): BackupRunStatus | null {
  if (result === 'error') {
    return { tone: 'error', spoken: [error], saved: null, carriers: [], error };
  }
  if (result !== 'success') return null;
  const carriers = run?.carriers;
  const folderWritten = carriers?.folder?.status === 'written';
  // On Android the folder is the device copy, so a zip it took is named there
  // rather than as Veloq's own storage, which the platform deletes with the app.
  const savedLocally = Platform.OS !== 'android' || !folderWritten;
  const saved = [
    ...(savedLocally ? [t('backup.recordSavedLocal')] : []),
    ...(carriers?.webdav?.status === 'written'
      ? [t('backup.recordSavedWebdav', { destination: destinations.webdav })]
      : []),
    ...(folderWritten
      ? [
          t(
            destinations.sharedFolder
              ? 'backup.recordSavedSharedFolder'
              : 'backup.recordSavedFolder',
            { destination: destinations.folder }
          ),
        ]
      : []),
    ...(carriers?.icloud?.status === 'written' ? [t('backup.recordSavedIcloud')] : []),
    ...(carriers?.googleDrive?.status === 'written'
      ? [t('backup.recordSavedGoogleDrive', { destination: destinations.googleDrive })]
      : []),
  ];
  const missed: BackupRunStatus['carriers'] = [];
  for (const [id, outcome] of Object.entries(carriers ?? {})) {
    const notWritten = t('backup.carrierNotWritten', { destination: carrierName(t, id) });
    if (outcome.status === 'failed') {
      const kind = outcome.kind === 'unknown' ? 'transport' : outcome.kind;
      missed.push({ id, state: 'failed', lines: [notWritten, t(failureMessageKeyFor(id, kind))] });
    } else if (outcome.status === 'skipped' && outcome.reason === 'no-radio') {
      missed.push({ id, state: 'owed', lines: [notWritten, t('backup.carrierSentWhenOnline')] });
    } else if (outcome.status === 'skipped' && outcome.reason === 'unread') {
      missed.push({ id, state: 'owed', lines: [notWritten, t('backup.carrierSetupUnread')] });
    }
  }
  return {
    tone: missed.length > 0 ? 'error' : 'success',
    spoken: [...saved, ...missed.flatMap((carrier) => carrier.lines)],
    saved,
    carriers: missed,
    error: null,
  };
}
