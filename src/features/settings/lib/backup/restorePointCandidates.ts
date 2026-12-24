/**
 * The carriers the history lists, in the order it lists them. The history
 * screen and the backup screen's count of plain copies both read through here,
 * so a destination is asked the same way by each.
 */

import {
  folderBackend,
  getBackupFolderName,
  icloudBackend,
  isIcloudSupported,
  localBackend,
  webdavBackend,
} from '../autobackup';
import {
  googleDriveBackend,
  isGoogleDriveSupported,
  loadGoogleDriveAccount,
} from '../autobackup/backends/googleDriveBackend';
import type { RestorePointCandidate } from './restorePoints';

export async function restorePointCandidates(webdavSet: boolean): Promise<RestorePointCandidate[]> {
  const driveAccount = isGoogleDriveSupported() ? await loadGoogleDriveAccount() : null;
  return [
    ...(webdavSet ? [{ backend: webdavBackend, quiet: false }] : []),
    ...(getBackupFolderName() ? [{ backend: folderBackend, quiet: false }] : []),
    ...(driveAccount ? [{ backend: googleDriveBackend, quiet: false }] : []),
    // The backups an earlier build wrote to iCloud Drive are still there, read only.
    ...(isIcloudSupported() ? [{ backend: icloudBackend, quiet: true }] : []),
    { backend: localBackend, quiet: false },
  ];
}
