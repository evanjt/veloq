import { FfiProviderState_Tags, FfiSourceKind, type FfiNotifyTiming } from 'veloqrs';

import type { Source } from '@/shared/app/source';
import { useCanNotify } from '@/shared/app/source/sessionNotify';
import { useLibraryOrigin } from '@/shared/app/source/useLibraryOrigin';

import { useAccountScreen } from './useAccountScreen';

interface NotifyAnswer {
  /** Whether an alert can arrive: the library can announce, and a refused Garmin key is not all it has. */
  canEnable: boolean;
  /** A Garmin source is held but Garmin refused its key. */
  garminKeyLost: boolean;
  /** A Garmin source supplies the alerts, which come when the pull runs on open. */
  garminSupplies: boolean;
  /** How the library tells the athlete of a change, once the engine has answered. */
  timing: FfiNotifyTiming | undefined;
}

/**
 * The one answer every notification surface reads. The library still counts a Garmin source
 * whose key Garmin refused, but nothing is pulled through it, so with no intervals.icu source
 * beside it no alert can arrive.
 */
export function useNotifyAnswer(source: Source | null): NotifyAnswer {
  const librarySupplies = useCanNotify(source);
  const origin = useLibraryOrigin();
  const { data } = useAccountScreen();
  const garminKeyLost =
    data?.providers.some(
      (p) => p.kind === FfiSourceKind.Garmin && p.state.tag === FfiProviderState_Tags.KeyNeeded
    ) ?? false;
  return {
    canEnable: librarySupplies && !(garminKeyLost && !origin.intervals),
    garminKeyLost,
    garminSupplies: origin.garmin,
    timing: data?.compare.now.notify,
  };
}
