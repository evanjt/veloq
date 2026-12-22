import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { useDebugStore } from '../stores/DebugStore';

/** The application id of the development build, which the test flows drive. */
const DEV_APP_ID = 'com.veloq.app.dev';

/** Whether a developer screen may open: unlocked in settings, or the development build. */
export function developerLinksOpen(): boolean {
  const config = Constants.expoConfig;
  const appId = Platform.OS === 'ios' ? config?.ios?.bundleIdentifier : config?.android?.package;
  return appId === DEV_APP_ID || useDebugStore.getState().unlocked;
}
