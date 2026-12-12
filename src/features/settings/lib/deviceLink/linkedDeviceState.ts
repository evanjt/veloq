import type { TFunction } from 'i18next';
import type { FfiLinkedDevice } from 'veloqrs';
import { formatDateTime } from '@/shared/format';

/** One linked device's state in words, shared by the list, the sheet and the device screen. */
export function linkedDeviceState(
  device: Pick<FfiLinkedDevice, 'connectedSince' | 'lastSeenAt'>,
  t: TFunction
): string {
  if (device.connectedSince != null) return t('remoteLink.connectedNow');
  if (device.lastSeenAt == null) return t('remoteLink.neverSeen');
  return t('remoteLink.lastSeen', { date: formatDateTime(device.lastSeenAt * 1000) });
}
