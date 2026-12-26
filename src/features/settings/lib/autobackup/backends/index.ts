export type { BackupBackend, BackupEntry, RestoreSource } from './types';
export { localBackend } from './localBackend';
export { webdavBackend, testWebdavConnection } from './webdavBackend';
export type { WebdavTestOutcome } from './webdavBackend';
export {
  folderBackend,
  pickBackupFolder,
  getBackupFolderName,
  forgetBackupFolder,
  isBackupFolderOnPhone,
  isSharedBackupFolder,
  startBackupFolder,
  stopBackupFolder,
  isDeviceCopyStopped,
} from './folderBackend';
export { googleDriveBackend } from './googleDriveBackend';
export {
  icloudBackend,
  isIcloudSupported,
  isIcloudSwitchOn,
  setIcloudSwitch,
} from './icloudBackend';
