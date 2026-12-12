/**
 * Scenario: the athlete taps Show on the recovery key.
 *
 * Expected behaviour: the key is shown only after the device lock agrees, a
 * refusal or a failure of the lock shows nothing, and a device with no lock
 * set shows it without asking.
 */
import * as LocalAuthentication from 'expo-local-authentication';

import { createBackupKeyOwner } from '@/features/settings/lib/backup/backupKey';
import {
  createDeviceAuthenticator,
  type LocalAuthenticator,
} from '@/features/settings/lib/deviceAuthentication';

const RECOVERY = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function lock(level: LocalAuthentication.SecurityLevel, answer: boolean | Error) {
  const local: LocalAuthenticator = {
    getEnrolledLevelAsync: jest.fn(async () => level),
    authenticateAsync: jest.fn(async () => {
      if (answer instanceof Error) throw answer;
      return { success: answer };
    }),
  };
  return local;
}

function ownerBehind(local: LocalAuthenticator) {
  const held = new Map<string, string>();
  const entry = { seal: { keyId: '01', wraps: [] }, recoveryKey: RECOVERY, savedOn: null };
  held.set('entry', JSON.stringify(entry));
  return createBackupKeyOwner({
    engine: {} as never,
    vault: {
      read: async () => held.get('entry') ?? null,
      write: async (value) => void held.set('entry', value),
      remove: async () => void held.delete('entry'),
    },
    platform: {
      ensurePlatformKey: async () => ({ status: 'recovery-required' as const }),
    },
    authenticate: createDeviceAuthenticator(local, () => 'Show your recovery key'),
    now: () => new Date('2026-12-03T10:00:00Z'),
  });
}

describe('Show asks the device lock first', () => {
  it('shows the key once the lock agrees, after asking with the prompt', async () => {
    const local = lock(LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG, true);
    await expect(ownerBehind(local).showRecoveryKey()).resolves.toBe(
      'ABCD EFGH IJKL MNOP QRST UVWX YZ'
    );
    expect(local.authenticateAsync).toHaveBeenCalledWith({
      promptMessage: 'Show your recovery key',
      disableDeviceFallback: false,
    });
  });

  it('shows nothing when the lock refuses or fails', async () => {
    const refused = lock(LocalAuthentication.SecurityLevel.SECRET, false);
    await expect(ownerBehind(refused).showRecoveryKey()).resolves.toBeNull();
    const failed = lock(LocalAuthentication.SecurityLevel.SECRET, new Error('lockout'));
    await expect(ownerBehind(failed).showRecoveryKey()).resolves.toBeNull();
  });

  it('shows the key with no prompt on a device with no lock set', async () => {
    const local = lock(LocalAuthentication.SecurityLevel.NONE, false);
    await expect(ownerBehind(local).showRecoveryKey()).resolves.not.toBeNull();
    expect(local.authenticateAsync).not.toHaveBeenCalled();
  });
});
