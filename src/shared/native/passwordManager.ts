import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

/** The account name the recovery key is saved under in the athlete's password manager. */
export const RECOVERY_KEY_USERNAME = 'Veloq recovery key';

/**
 * How the save-password prompt ended. `saved`: the platform took the credential. `cancelled`: the
 * athlete dismissed the prompt, and nothing else opens. `refused`: the platform would not show or
 * run it, or this build has no such call, and the caller falls back to the share sheet.
 */
type PasswordSaveResult = 'saved' | 'cancelled' | 'refused';

interface VeloqPasswordModule {
  savePasswordCredential(username: string, password: string): Promise<PasswordSaveResult>;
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
  const mod = requireOptionalNativeModule<Partial<VeloqPasswordModule>>('VeloqBackupExclusion');
  if (!mod?.savePasswordCredential) return 'refused';
  try {
    const result = await mod.savePasswordCredential(username, password);
    return result === 'saved' || result === 'cancelled' ? result : 'refused';
  } catch {
    return 'refused';
  }
}
