import { Platform } from 'react-native';

import { veloqPasswordSave } from './modules';
import type { PasswordSaveResult } from './modules';

/** The account name the recovery key is saved under in the athlete's password manager. */
export const RECOVERY_KEY_USERNAME = 'Veloq recovery key';

/**
 * The account name for a key made on `madeOn`, a local date. A password manager
 * matches an entry by its name, so a key made on another day is saved as a new
 * entry instead of overwriting the one it replaces.
 */
export function recoveryKeyUsername(madeOn: string | null): string {
  return madeOn ? `${RECOVERY_KEY_USERNAME} ${madeOn}` : RECOVERY_KEY_USERNAME;
}

/**
 * Ask the platform to save a username and password, so the installed password manager shows its
 * own save prompt: the credential manager on Android, a username and password form on iOS that
 * the system offers to save on submit. Anything but a clear `saved` or `cancelled` is `refused`.
 */
export async function savePasswordCredential(
  username: string,
  password: string
): Promise<PasswordSaveResult> {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return 'refused';
  const mod = veloqPasswordSave();
  if (!mod) return 'refused';
  try {
    const result = await mod.savePasswordCredential(username, password);
    return result === 'saved' || result === 'cancelled' ? result : 'refused';
  } catch {
    return 'refused';
  }
}
