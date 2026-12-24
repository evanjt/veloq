import { useLibraryOrigin } from '@/shared/app/source/useLibraryOrigin';

import { useUsesGarmin } from './useGarminOffer';

/**
 * Whether the Garmin sign-in can serve the athlete: no intervals.icu account is connected, or the
 * account syncs Garmin. An athlete with intervals.icu and no Garmin has no use for it.
 */
export function useGarminSignInUseful(): boolean {
  const origin = useLibraryOrigin();
  const usesGarmin = useUsesGarmin();
  return !origin.intervals || usesGarmin;
}
