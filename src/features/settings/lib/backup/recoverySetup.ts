import { router } from 'expo-router';

import { backupKey } from '@/features/settings/lib/backup/backupKey';

/**
 * The recovery key screen, opened where a backup or export would otherwise
 * wait on it: turning backup on, Back up now and Export. Nothing opens once
 * the key is saved, or when its state cannot be read.
 */
export async function openRecoverySetupStep(): Promise<boolean> {
  const due = await backupKey.recoverySetupDue().catch(() => false);
  if (due) router.push('/recovery-key');
  return due;
}
