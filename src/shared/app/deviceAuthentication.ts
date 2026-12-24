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
    requireConfirmation?: boolean;
  }): Promise<{ success: boolean; error?: string }>;
}

/** Why the phone's lock answered as it did. */
export type DeviceUnlockResult = 'unlocked' | 'cancelled' | 'failed' | 'noScreenLock';

/** The errors that say the phone has no screen lock, and no others: a probe that failed is not one. */
const NO_SCREEN_LOCK_ERRORS = new Set(['passcode_not_set', 'not_enrolled']);
const CANCELLED_ERRORS = new Set(['user_cancel', 'system_cancel', 'app_cancel', 'user_fallback']);

/**
 * Asks the phone's lock with a prompt per purpose and says why it answered as it did. A missing
 * screen lock is reported only on an explicit answer, because the enrolled level reads as none
 * on an iPhone whenever the capability probe errors for any reason.
 */
export function createDeviceUnlock(
  local: LocalAuthenticator,
  promptMessage: () => string,
  options: { requireConfirmation?: boolean } = {}
): () => Promise<DeviceUnlockResult> {
  return async () => {
    try {
      const result = await local.authenticateAsync({
        promptMessage: promptMessage(),
        disableDeviceFallback: false,
        ...(options.requireConfirmation === undefined
          ? {}
          : { requireConfirmation: options.requireConfirmation }),
      });
      if (result.success) return 'unlocked';
      if (result.error && NO_SCREEN_LOCK_ERRORS.has(result.error)) return 'noScreenLock';
      if (result.error && CANCELLED_ERRORS.has(result.error)) return 'cancelled';
      return 'failed';
    } catch {
      return 'failed';
    }
  };
}

/** `unknown` when the probe errors, which is not the same answer as a phone with no lock. */
export type ScreenLock = 'set' | 'none' | 'unknown';

/** The one reader of the enrolled level, so the recovery key, app lock and storage notes agree. */
export async function readScreenLock(
  local: Pick<LocalAuthenticator, 'getEnrolledLevelAsync'> = LocalAuthentication
): Promise<ScreenLock> {
  try {
    return (await local.getEnrolledLevelAsync()) === LocalAuthentication.SecurityLevel.NONE
      ? 'none'
      : 'set';
  } catch {
    return 'unknown';
  }
}

/** True once the device lock agrees, false when it refuses, is cancelled or fails. */
export function createDeviceAuthenticator(
  local: LocalAuthenticator,
  promptMessage: () => string
): () => Promise<boolean> {
  return async () => {
    try {
      const lock = await readScreenLock(local);
      if (lock === 'unknown') return false;
      if (lock === 'none') return true;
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

/**
 * The app lock's unlock. A face unlock on Android takes a glance with no extra tap, and the
 * passcode stays the fallback.
 */
export const appUnlock = createDeviceUnlock(LocalAuthentication, () => i18n.t('appLock.prompt'), {
  requireConfirmation: false,
});

/**
 * Whether the phone has a screen lock to ask. A probe that errors reads as having one, because
 * the unlock itself reports a missing lock explicitly and a wrong guess here would disable the
 * switch on a phone that could use it.
 */
export async function deviceHasScreenLock(
  local: Pick<LocalAuthenticator, 'getEnrolledLevelAsync'> = LocalAuthentication
): Promise<boolean> {
  return (await readScreenLock(local)) !== 'none';
}
