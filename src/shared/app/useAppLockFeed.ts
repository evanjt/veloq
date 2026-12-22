/**
 * Feeds the app lock from the root layout: the app's foreground and background changes go to the
 * decision, and the native cover is told whether the recorder is in front each time that changes,
 * so it knows before the app can leave.
 */
import { useEffect } from 'react';
import { usePathname } from 'expo-router';

import { isRecorderInFront, reportRecorderInFront, startAppLock } from './appLock';
import { useScreenPathname } from './screenUnderSheet';

export function useAppLockFeed(): void {
  const pathname = usePathname();
  const screenPath = useScreenPathname();
  const recorderInFront = isRecorderInFront(pathname, screenPath);

  useEffect(() => startAppLock(), []);

  useEffect(() => {
    reportRecorderInFront(recorderInFront);
  }, [recorderInFront]);
}
