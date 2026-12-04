/**
 * The device's own lock, asked before the recovery key is shown: Face ID,
 * Touch ID, a fingerprint, or the passcode, PIN or pattern behind them.
 *
 * A device with no lock set has nothing to ask, so the key is shown. Refusing
 * there would keep the athlete from the one way into their backup on a new
 * phone, and the key is no safer on a phone anyone can open.
 */

import * as LocalAuthentication from 'expo-local-authentication';

import { i18n } from '@/i18n';

export interface LocalAuthenticator {
  getEnrolledLevelAsync(): Promise<LocalAuthentication.SecurityLevel>;
  authenticateAsync(options: {
    promptMessage: string;
    disableDeviceFallback: boolean;
  }): Promise<{ success: boolean }>;
}

/** True once the device lock agrees, false when it refuses, is cancelled or fails. */
export function createDeviceAuthenticator(
  local: LocalAuthenticator,
  promptMessage: () => string
): () => Promise<boolean> {
  return async () => {
    try {
      if ((await local.getEnrolledLevelAsync()) === LocalAuthentication.SecurityLevel.NONE) {
        return true;
      }
      const result = await local.authenticateAsync({
        promptMessage: promptMessage(),
        disableDeviceFallback: false,
      });
      return result.success;
    } catch {
      return false;
    }
  };
}

export const deviceAuthenticator = createDeviceAuthenticator(LocalAuthentication, () =>
  i18n.t('backup.recoveryKeyAuthPrompt')
);
