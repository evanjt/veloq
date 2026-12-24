import type { ActivitySummary } from 'veloqrs';

import { paceMinutesFromSpeed } from '@/shared/math/kinematics';
import { MPS_TO_KPH } from '@/shared/format/format';
import type { ChartConfig, ChartTypeId } from './chartConfig';

/** The engine's average for each stream it keeps one for, in the chart's own units. */
export type LaneAverages = Partial<Record<ChartTypeId, number>>;

interface StoredAverages {
  avgHr?: number | null | undefined;
  avgPower?: number | null | undefined;
}

/**
 * The averages the engine stores for an activity, keyed by the lane that draws
 * the stream: heart rate, power and cadence as stored, speed in km/h and pace
 * from the shown average speed on the pace lane's own basis, so a swim's is
 * minutes per 100 m where a run's is minutes per kilometre. A lane whose stream
 * has no stored average is absent, and reads the mean of its samples instead.
 */
export function engineLaneAverages(
  activity: StoredAverages,
  summary: ActivitySummary | undefined,
  configs: Record<ChartTypeId, ChartConfig>
): LaneAverages {
  const averages: LaneAverages = {};
  if (activity.avgHr && activity.avgHr > 0) averages.heartrate = activity.avgHr;
  if (activity.avgPower && activity.avgPower > 0) averages.power = activity.avgPower;
  const cadence = summary?.averageCadence;
  if (cadence != null && cadence > 0) averages.cadence = cadence;
  const speed = summary?.shownAverageSpeed;
  if (speed != null && speed > 0) {
    averages.speed = speed * MPS_TO_KPH;
    const paceMotion = configs.pace.motion;
    if (paceMotion?.kind === 'pace') {
      averages.pace = paceMinutesFromSpeed(speed, paceMotion.perMetres);
    }
  }
  return averages;
}
