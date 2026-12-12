/**
 * Scenario: a backup or export waits on the recovery key.
 *
 * Expected behaviour: the recovery key screen opens while the key is not
 * saved, and not once it is saved or when its state cannot be read.
 */
import { router } from 'expo-router';

import { openRecoverySetupStep } from '@/features/settings/lib/backup/recoverySetup';

const mockDue = jest.fn();
jest.mock('@/features/settings/lib/backup/backupKey', () => ({
  backupKey: { recoverySetupDue: () => mockDue() },
}));

beforeEach(() => {
  (router.push as jest.Mock).mockClear();
});

it('opens the key screen while the key is not saved', async () => {
  mockDue.mockResolvedValue(true);
  await expect(openRecoverySetupStep()).resolves.toBe(true);
  expect(router.push).toHaveBeenCalledWith('/recovery-key');
});

it('opens nothing once the key is saved, or when its state cannot be read', async () => {
  mockDue.mockResolvedValue(false);
  await expect(openRecoverySetupStep()).resolves.toBe(false);
  mockDue.mockRejectedValue(new Error('keychain locked'));
  await expect(openRecoverySetupStep()).resolves.toBe(false);
  expect(router.push).not.toHaveBeenCalled();
});
