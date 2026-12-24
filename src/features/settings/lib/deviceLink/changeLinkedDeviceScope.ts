import { remote } from 'veloqrs';

import { runSettingCommand } from '@/shared/storage/settingsStorage';
import { requestDeviceApproval } from '../deviceApproval';

/** Whether `next` holds a right `held` does not. Read is always held. Narrowing and no change are not widening. */
export function addsRight(held: readonly string[], next: readonly string[]): boolean {
  return next.some((right) => right !== 'read' && !held.includes(right));
}

/**
 * Sets a linked device's rights. Gaining one asks the device lock first; narrowing never asks, so
 * revoking a stranger's link cannot be refused. True once the engine holds `next`.
 */
export async function changeLinkedDeviceScope(
  id: string,
  held: readonly string[],
  next: string[]
): Promise<boolean> {
  if (addsRight(held, next) && (await requestDeviceApproval('widenScope')) === null) return false;
  return runSettingCommand(() => remote.setLinkedDeviceScope(id, next));
}
