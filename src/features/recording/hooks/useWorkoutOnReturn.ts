import { useEffect } from 'react';
import { AppState } from 'react-native';

import type { LiveStrengthSessionHandle } from '@/features/recording/hooks/useLiveStrengthSession';

/**
 * Rereads the workout when the app comes back to the front. A linked device may have changed it
 * while the app was away, and the engine ends a workout left running past its forgotten time and
 * saves one left in review, so the screen shows what the engine holds rather than asking.
 */
export function useWorkoutOnReturn(live: LiveStrengthSessionHandle): void {
  const { refresh } = live;
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => subscription.remove();
  }, [refresh]);
}
