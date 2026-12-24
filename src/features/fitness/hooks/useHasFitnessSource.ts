import { FfiDataKind, settings } from 'veloqrs';

import { useAuthStore } from '@/shared/app/AuthStore';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { useLibraryCan } from '@/shared/native/useSyncHealth';

/**
 * Whether the library can draw fitness, fatigue and form: a connected source brings them, or the
 * stored days still hold served figures, which outlive a removed or signed-out source. Veloq works
 * none of them out, so a library with neither draws no fitness chart. Demo, which holds fitness with no source
 * row, and a closed engine count as having one, so nothing is hidden before it is known.
 */
export function useHasFitnessSource(): boolean {
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const supplied = useLibraryCan(FfiDataKind.Fitness);
  const read = useEngineRead(['settings'], [isAuthenticated, isDemoMode]);
  const held = read(() => settings.getWellnessSource())?.fitnessHeld === true;
  return isDemoMode || supplied === undefined || supplied || held;
}
