import { paceUnitLabel } from './format';
import { formatPaceText } from './thresholdPace';

const METRES_PER_KM = 1000;

/**
 * The load a heart-rate trend is matched at, as the athlete reads it: `6:08/km`
 * (`/mi` when imperial) for a trend matched on pace, `220 W` for one matched on
 * power, and an empty string when the engine states neither.
 */
export function efficiencyReference(
  trend: { referencePaceSecsPerKm?: number | null; referencePowerWatts?: number | null },
  isMetric: boolean
): string {
  if (trend.referencePowerWatts != null) return `${Math.round(trend.referencePowerWatts)} W`;
  if (trend.referencePaceSecsPerKm != null && trend.referencePaceSecsPerKm > 0) {
    const metresPerSecond = METRES_PER_KM / trend.referencePaceSecsPerKm;
    return `${formatPaceText(metresPerSecond, isMetric)}${paceUnitLabel(isMetric)}`;
  }
  return '';
}
