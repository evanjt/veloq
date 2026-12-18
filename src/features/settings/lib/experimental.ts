import { useCallback } from 'react';
import { useDebugStore } from '../stores/DebugStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceFor, type Source } from '@/shared/app/source';
import { EXPERIMENTAL_FEATURES, type ExperimentalFeatureKey } from './experimentalFeatures';

interface ExperimentalSwitches {
  experimentalFeatures: Partial<Record<ExperimentalFeatureKey, boolean>>;
}

/**
 * A tour slide, card, row or screen that belongs to an experimental feature
 * names it here, and `surfaceShown` alone decides whether it shows.
 */
export interface ExperimentalSurface {
  experimental?: ExperimentalFeatureKey;
}

/** A surface shows only when its own entry is explicitly chosen on. */
export function isExperimentalOn(
  state: ExperimentalSwitches,
  key: ExperimentalFeatureKey
): boolean {
  return state.experimentalFeatures[key] === true;
}

/** A surface that names no experimental feature always shows; one that does, only while it is on. */
export function surfaceShown(state: ExperimentalSwitches, surface: ExperimentalSurface): boolean {
  return surface.experimental === undefined || isExperimentalOn(state, surface.experimental);
}

/**
 * How many experimental features are on. It counts through `isExperimentalOn` over the feature
 * list, so a stored key that is no longer a feature never counts.
 */
export function experimentalOnCount(state: ExperimentalSwitches): number {
  return EXPERIMENTAL_FEATURES.filter((feature) => isExperimentalOn(state, feature.key)).length;
}

/** Whether one experimental feature is on, for a render. */
export function useExperimental(key: ExperimentalFeatureKey): boolean {
  return useDebugStore((s) => isExperimentalOn(s, key));
}

/** `surfaceShown` bound to the current switches, for filtering a list in a render. */
export function useSurfaceShown(): (surface: ExperimentalSurface) => boolean {
  const experimentalFeatures = useDebugStore((s) => s.experimentalFeatures);
  return useCallback(
    (surface: ExperimentalSurface) => surfaceShown({ experimentalFeatures }, surface),
    [experimentalFeatures]
  );
}

/**
 * Whether the Garmin account's own surfaces show: the sign-in, the connector, the
 * pull and its row, the connect offer and the provenance line. They belong to every
 * library, so only a demo, which has no Garmin to connect, keeps them behind the
 * `garminUpdate` switch. The swap, the stub update, the automatic swap and the upload
 * of originals change intervals.icu's copy and read the switch itself. A null source
 * is the first screen, before anyone is signed in.
 */
export function garminAccountShown(state: ExperimentalSwitches, source: Source | null): boolean {
  return source?.id !== 'demo' || isExperimentalOn(state, 'garminUpdate');
}

/** `garminAccountShown` for the signed-in library, for a render. */
export function useGarminAccountShown(): boolean {
  const authMethod = useAuthStore((s) => s.authMethod);
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const athleteId = useAuthStore((s) => s.athleteId);
  const experimentalFeatures = useDebugStore((s) => s.experimentalFeatures);
  return garminAccountShown(
    { experimentalFeatures },
    sourceFor({ authMethod, isDemoMode, athleteId })
  );
}

/** Whether one experimental feature is on, for code outside a render. */
export function experimentalOn(key: ExperimentalFeatureKey): boolean {
  return isExperimentalOn(useDebugStore.getState(), key);
}
