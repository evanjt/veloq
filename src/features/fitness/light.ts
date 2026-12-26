/**
 * What a module that must not load the Fitness components needs: the primary sport tables,
 * whether a fitness source is linked, and the best effort labels. The display settings screen
 * reaches it because the barrel loads that screen mid-cycle, before its stores.
 * `scripts/lint-feature-imports.mjs` counts an import of it as a barrel import.
 */
export {
  PRIMARY_SPORT_FAMILY,
  PRIMARY_SPORT_OF_FAMILY,
  type PrimarySport,
} from './stores/SportPreferenceStore';
export { useHasFitnessSource } from './hooks/useHasFitnessSource';
export { bestEffortCheckpointLabel, bestEffortDisplay } from './lib/bestEfforts';
