import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { useDebugStore } from '../stores/DebugStore';

/** The application id of the development build, which the test flows drive. */
const DEV_APP_ID = 'com.veloq.app.dev';

/**
 * Whether this is the development build. The unlocked debug switch does not
 * make one: a release build answers false whatever the athlete unlocked.
 */
export function developmentBuild(): boolean {
  const config = Constants.expoConfig;
  const appId = Platform.OS === 'ios' ? config?.ios?.bundleIdentifier : config?.android?.package;
  return appId === DEV_APP_ID;
}

/** Whether a developer screen may open: unlocked in settings, or the development build. */
export function developerLinksOpen(): boolean {
  return developmentBuild() || useDebugStore.getState().unlocked;
}
