import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { readScreenLock, type ScreenLock } from '@/shared/app/deviceAuthentication';

/**
 * The phone's screen lock as it reads now, and again each time Veloq comes to the front. The
 * athlete may remove the lock in the phone's settings while Veloq is in the background. Null
 * until the first read answers.
 */
export function useScreenLock(): ScreenLock | null {
  const [lock, setLock] = useState<ScreenLock | null>(null);

  useEffect(() => {
    let live = true;
    const read = () => {
      void readScreenLock().then((next) => {
        if (live) setLock(next);
      });
    };
    read();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') read();
    });
    return () => {
      live = false;
      subscription.remove();
    };
  }, []);

  return lock;
}
