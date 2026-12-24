import type { BackupCarrier } from './types';

/**
 * Whether a destination is set up, from its own state. One that could not be read this launch
 * counts as set up, so a debt to it is not dropped for a read that failed.
 */
export async function carrierIsSetUp(
  carrier: Pick<BackupCarrier, 'isAvailable' | 'unread' | 'isSetUp'>
): Promise<boolean> {
  try {
    if (carrier.isSetUp) return await carrier.isSetUp();
    return (await carrier.isAvailable()) || carrier.unread?.() === true;
  } catch {
    return true;
  }
}
