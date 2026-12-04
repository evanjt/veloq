import { paceUnitLabel, swimPaceUnitLabel, formatDecimal } from '@/shared/format';
import type { BestEffort as BestEffortValue, ClimbBest } from '@/features/stats';
import { M_TO_FT, formatDurationHuman } from '@/shared/format/format';
import { FfiBestEffortKind, type BestEffort } from 'veloqrs';
import type { TFunction } from 'i18next';
import type { PrimarySport } from '../stores/SportPreferenceStore';
import { ABSENT } from '@/shared/format/absent';

/**
 * A best effort's checkpoint in the athlete's language: a power duration as
 * a duration, a race distance under its own name. A race distance keeps its
 * metric name whatever the unit setting, since the checkpoint is the metric
 * distance and a 5 km race is not renamed for an imperial reader.
 */
export function bestEffortCheckpointLabel(
  effort: Pick<BestEffort, 'kind' | 'checkpoint'>,
  t: TFunction
): string {
  if (effort.kind === FfiBestEffortKind.Duration) return formatDurationHuman(effort.checkpoint);
  if (effort.kind === FfiBestEffortKind.HalfMarathon) {
    return t('bestEffortsScreen.checkpoint.halfMarathon');
  }
  if (effort.kind === FfiBestEffortKind.Marathon) return t('bestEffortsScreen.checkpoint.marathon');
  if (effort.kind === FfiBestEffortKind.Mile) return t('bestEffortsScreen.checkpoint.mile');
  return effort.checkpoint < 1000
    ? t('bestEffortsScreen.checkpoint.metres', { value: Math.round(effort.checkpoint) })
    : t('bestEffortsScreen.checkpoint.kilometres', {
        value: Math.round(effort.checkpoint / 100) / 10,
      });
}

// Power for cycling, pace per km or mile for running, pace per 100 m or 100 yd for swimming.
export function formatEffortValue(
  effort: Pick<BestEffortValue, 'value' | 'paceMetricText' | 'paceImperialText'>,
  sport: PrimarySport,
  wattsUnit: string,
  isMetric: boolean
): string {
  const { value } = effort;
  if (value === null || !Number.isFinite(value)) return ABSENT;

  if (sport === 'Cycling') {
    return `${Math.round(value)} ${wattsUnit}`;
  }
  if (sport === 'Running' || sport === 'Swimming') {
    const text = isMetric ? effort.paceMetricText : effort.paceImperialText;
    if (text === null) return ABSENT;
    return `${text}${sport === 'Running' ? paceUnitLabel(isMetric) : swimPaceUnitLabel(isMetric)}`;
  }
  return ABSENT;
}

/** Windows from this length up are read as climbing rate, shorter ones as vertical power. */
const VAM_FROM_WINDOW_S = 300;

interface ClimbUnits {
  wattsPerKg: string;
  metresPerHour: string;
  feetPerHour: string;
}

// Vertical power per kilogram for a short window, vertical metres or feet per hour for a long one.
export function formatClimbValue(best: ClimbBest, isMetric: boolean, units: ClimbUnits): string {
  if (best.windowS < VAM_FROM_WINDOW_S) {
    if (best.wattsPerKg === null || !Number.isFinite(best.wattsPerKg)) return ABSENT;
    return `${formatDecimal(best.wattsPerKg, 2)} ${units.wattsPerKg}`;
  }
  if (best.vam === null || !Number.isFinite(best.vam)) return ABSENT;
  return isMetric
    ? `${formatDecimal(best.vam, 0)} ${units.metresPerHour}`
    : `${formatDecimal(best.vam * M_TO_FT, 0)} ${units.feetPerHour}`;
}

/**
 * How many rows each list of bests holds once read: the engine reads five
 * power or run checkpoints, four swim ones and six climbing windows. A
 * placeholder draws the same count, so the card does not grow when it arrives.
 */
export const BEST_EFFORT_ROW_COUNT: Record<PrimarySport | 'climbing', number> = {
  Cycling: 5,
  Running: 5,
  Swimming: 4,
  climbing: 6,
};
