import type { TFunction } from 'i18next';
import { isBackupFolderOnPhone } from '@/features/settings/lib/autobackup';
import { carrierName } from './restorePoints';

// A folder on this phone is the device's own copy, so it reads as the device, once.
export function destinationNames(t: TFunction, ids: readonly string[]): string {
  const onPhone = ids.includes('folder') && isBackupFolderOnPhone();
  const places = ids.map((id) => (onPhone && id === 'folder' ? 'device' : id));
  return [...new Set(places)]
    .map((id) => (id === 'device' ? t('backupDestinations.device') : carrierName(t, id)))
    .join(', ');
}
