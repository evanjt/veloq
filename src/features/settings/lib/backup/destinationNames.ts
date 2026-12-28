import type { TFunction } from 'i18next';
import { isBackupFolderOnPhone } from '@/features/settings/lib/autobackup';
import { carrierName } from './restorePoints';

// A folder on this phone is the device's own copy, so it reads as the device, once.
// As a title, a list that leads with the device starts with a capital.
export function destinationNames(t: TFunction, ids: readonly string[], asTitle = false): string {
  const onPhone = ids.includes('folder') && isBackupFolderOnPhone();
  const places = ids.map((id) => (onPhone && id === 'folder' ? 'device' : id));
  return [...new Set(places)]
    .map((id, index) =>
      id === 'device'
        ? t(asTitle && index === 0 ? 'backupDestinations.deviceTitle' : 'backupDestinations.device')
        : carrierName(t, id)
    )
    .join(', ');
}
