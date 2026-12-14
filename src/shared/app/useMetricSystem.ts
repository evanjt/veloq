import { useUnitPreference, resolveIsMetric } from './UnitPreferenceStore';

// The engine resolves the unit system. Subscribe so the component re-renders when its answer or
// the choice changes.
export function useMetricSystem(): boolean {
  useUnitPreference((state) => state.unitPreference);
  useUnitPreference((state) => state.resolvedUnitSystem);

  return resolveIsMetric();
}
