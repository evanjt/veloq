import type { BackupCarrier } from './types';
import { folderBackend } from './folderBackend';
import { googleDriveBackend } from './googleDriveBackend';
import { icloudBackend } from './icloudBackend';
import { webdavBackend } from './webdavBackend';

/**
 * Every place an automatic backup writes the record zip. A run hands the zip
 * to each one whose `isAvailable` is true, so the athlete does not pick one.
 * iCloud is available on iPhone for a metadata-only backup alone.
 */
export const backupCarriers: BackupCarrier[] = [
  webdavBackend,
  folderBackend,
  googleDriveBackend,
  icloudBackend,
];
