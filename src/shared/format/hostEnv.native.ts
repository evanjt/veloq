import { AppState, I18nManager } from 'react-native';
import { getCalendars } from 'expo-localization';

export const isRtl = (): boolean => I18nManager.isRTL;

export function onAppForeground(onForeground: () => void): void {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') onForeground();
  });
}

export const uses24hourClock = (): boolean | null => getCalendars()[0]?.uses24hourClock ?? null;
