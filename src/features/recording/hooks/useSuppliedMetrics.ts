import { useMemo } from 'react';
import { useAuthStore } from '@/shared/app/AuthStore';
import { metricsSuppliedByAll, useSensorStore } from '@/features/sensors';
import type { SuppliedMetric } from '../lib/dataFields';

const EVERYTHING: readonly SuppliedMetric[] = ['heartRate', 'power', 'cadence', 'footPod'];

/** The metrics the athlete's paired sensors supply, all of them in demo, whose driver simulates every sensor. */
export function useSuppliedMetrics(): readonly SuppliedMetric[] {
  const knownSensors = useSensorStore((s) => s.knownSensors);
  const suppliedKinds = useSensorStore((s) => s.suppliedKinds);
  const isDemo = useAuthStore((s) => s.isDemoMode);
  return useMemo(
    () => (isDemo ? EVERYTHING : metricsSuppliedByAll(knownSensors, suppliedKinds)),
    [isDemo, knownSensors, suppliedKinds]
  );
}
