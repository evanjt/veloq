import { useState } from 'react';

import type { ActivityType } from '@/types';
import { defaultEntrySport } from '../lib/recordEntry';

/**
 * The sport Start begins before the athlete chooses one. It is held from the first read that
 * names a sport, so a sync landing on the open screen never changes what Start begins.
 */
export function useHeldEntrySport(
  recent: readonly ActivityType[],
  library: readonly ActivityType[]
): ActivityType {
  const current = defaultEntrySport(recent, library);
  const known = recent.length > 0 || library.length > 0;
  const [held, setHeld] = useState<ActivityType | null>(known ? current : null);

  // Set while rendering, as React expects for a value kept from an earlier read, so the first
  // paint after a sport is known already holds it.
  if (held === null && known) setHeld(current);

  return held ?? current;
}
