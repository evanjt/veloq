/**
 * Whether the athlete chose to set up intervals.icu and a Garmin key together.
 *
 * The intervals.icu sign-in leaves the app for the browser and may restart it,
 * so the choice is kept on the device. Once the sign-in has landed, the Garmin
 * key sheet opens and clears it, whether the key is connected or skipped.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'pending_garmin_setup';

export async function setPendingGarminSetup(pending: boolean): Promise<void> {
  if (pending) await AsyncStorage.setItem(KEY, '1');
  else await AsyncStorage.removeItem(KEY);
}

export async function readPendingGarminSetup(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(KEY)) === '1';
  } catch {
    // empty-on-error: an unreadable flag is a sheet not shown, and the Sources page still offers the key
    return false;
  }
}
