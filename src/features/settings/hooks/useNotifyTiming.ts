import type { FfiNotifyTiming } from 'veloqrs';

import { useAccountScreen } from './useAccountScreen';

/**
 * How the library tells the athlete of a change, from the compare read the
 * account screen already makes, or undefined while the engine has not answered.
 */
export function useNotifyTiming(): FfiNotifyTiming | undefined {
  const { data } = useAccountScreen();
  return data?.compare.now.notify;
}
