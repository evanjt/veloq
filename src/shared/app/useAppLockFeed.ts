/**
 * Feeds the app lock from the root layout: the app's foreground and background changes go to the
 * decision, and the native cover is told whether the recorder is in front each time that changes,
 * so it knows before the app can leave. Answers whether the lock screen covers the app, worked
 * out in the render from the path on display, so the first frame at the recorder is never
 * covered and a dialog raised before the next render reads the same answer.
 */
import { useEffect, useLayoutEffect } from 'react';
import { usePathname } from 'expo-router';

import { useAuthStore } from './AuthStore';
import {
  isRecorderInFront,
  lockCovers,
  reportRecorderInFront,
  reportSignedIn,
  startAppLock,
  useAppLock,
} from './appLock';
import { useScreenPathname } from './screenUnderSheet';

export function useAppLockFeed(): boolean {
  const pathname = usePathname();
  const screenPath = useScreenPathname();
  const recorderInFront = isRecorderInFront(pathname, screenPath);
  const locked = useAppLock((s) => s.locked);
  const signedIn = useAuthStore((s) => !s.isLoading && (s.isAuthenticated || s.isDemoMode));

  useEffect(() => startAppLock(), []);

  useLayoutEffect(() => {
    reportRecorderInFront(recorderInFront);
  }, [recorderInFront]);

  useLayoutEffect(() => {
    reportSignedIn(signedIn);
  }, [signedIn]);

  return lockCovers({ locked, signedIn, recorderInFront });
}
