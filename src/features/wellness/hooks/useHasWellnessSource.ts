import { settings, type FfiWellnessSource } from 'veloqrs';

import { useAuthStore } from '@/shared/app/AuthStore';
import { useEngineRead } from '@/shared/native/useEngineSubscription';

/**
 * Whether the library has a source that serves wellness. The engine owns the
 * answer; a closed engine, and demo, which holds wellness with no source row,
 * count as having one so nothing is hidden before it is known.
 */
export function useHasWellnessSource(): boolean {
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const read = useEngineRead(['settings'], [isAuthenticated, isDemoMode]);
  const source = read(() => settings.getWellnessSource());
  return isDemoMode || source === undefined || source.available;
}

/**
 * The same answer for a caller outside React (the headless insight ranking). A read that throws
 * counts as having a source, so a closed engine hides nothing.
 */
export function hasWellnessSourceNow(): boolean {
  if (useAuthStore.getState().isDemoMode) return true;
  try {
    const source = settings.getWellnessSource();
    return source === undefined || source.available;
  } catch {
    // empty-on-error: an unreadable source is unknown, and unknown hides nothing.
    return true;
  }
}

/**
 * The engine's answer to which source serves the library's wellness, for a
 * surface that names it. Undefined when the engine has not answered or in demo,
 * so nothing is named before it is known.
 */
export function useWellnessSource(): FfiWellnessSource | undefined {
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const read = useEngineRead(['settings'], [isAuthenticated, isDemoMode]);
  const source = read(() => settings.getWellnessSource());
  return isDemoMode ? undefined : source;
}

/**
 * The same answer for a caller outside React (the headless insight ranking).
 * Undefined in demo or when the read throws, so nothing is named before it is known.
 */
export function wellnessSourceNow(): FfiWellnessSource | undefined {
  if (useAuthStore.getState().isDemoMode) return undefined;
  try {
    return settings.getWellnessSource();
  } catch {
    // empty-on-error: an unreadable source is unknown, and unknown names nothing.
    return undefined;
  }
}
