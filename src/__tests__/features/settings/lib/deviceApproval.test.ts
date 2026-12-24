import * as LocalAuthentication from 'expo-local-authentication';

import { requestDeviceApproval } from '@/features/settings/lib/deviceApproval';

jest.mock('expo-local-authentication', () => ({
  ...jest.requireActual('expo-local-authentication'),
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC: 2 },
}));

function lock(level: number, success: boolean) {
  return {
    getEnrolledLevelAsync: jest.fn(async () => level),
    authenticateAsync: jest.fn(async () => ({ success })),
  };
}

describe('requestDeviceApproval', () => {
  it('gives an approval when the lock agrees', async () => {
    const local = lock(LocalAuthentication.SecurityLevel.SECRET, true);
    expect(await requestDeviceApproval('pairing', local)).not.toBeNull();
    expect(local.authenticateAsync).toHaveBeenCalledTimes(1);
  });

  it('gives none when the lock refuses', async () => {
    const local = lock(LocalAuthentication.SecurityLevel.SECRET, false);
    expect(await requestDeviceApproval('decryptedExport', local)).toBeNull();
  });

  it('gives an approval without a prompt on a phone with no lock set', async () => {
    const local = lock(LocalAuthentication.SecurityLevel.NONE, false);
    expect(await requestDeviceApproval('widenScope', local)).not.toBeNull();
    expect(local.authenticateAsync).not.toHaveBeenCalled();
  });

  it('gives none when the prompt throws', async () => {
    const local = lock(LocalAuthentication.SecurityLevel.SECRET, true);
    local.authenticateAsync.mockRejectedValue(new Error('boom'));
    expect(await requestDeviceApproval('pairing', local)).toBeNull();
  });
});
