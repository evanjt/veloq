import { paceUnitLabel, swimPaceUnitLabel, formatDecimal } from '@/shared/format';
import type { BestEffort as BestEffortValue, ClimbBest } from '@/features/stats';
import { M_TO_FT, formatDurationHuman, formatDurationOrNull } from '@/shared/format/format';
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

/**
 * The lead value and the line under it for one effort. Cycling leads with
 * power over watts per kilogram; a running or swimming distance leads with
 * its finish time over the engine's pace.
 */
export function bestEffortDisplay(
  effort: Pick<
    BestEffortValue,
    'value' | 'time' | 'wattsPerKg' | 'paceMetricText' | 'paceImperialText'
  >,
  sport: PrimarySport,
  wattsUnit: string,
  wattsPerKgUnit: string,
  isMetric: boolean
): { lead: string; secondary: string | null } {
  if (sport === 'Cycling') {
    const perKg =
      effort.wattsPerKg !== null
        ? `${formatDecimal(effort.wattsPerKg, 2)} ${wattsPerKgUnit}`
        : null;
    return { lead: formatEffortValue(effort, sport, wattsUnit, isMetric), secondary: perKg };
  }
  const pace = formatEffortValue(effort, sport, wattsUnit, isMetric);
  return {
    lead: formatDurationOrNull(effort.time) ?? ABSENT,
    secondary: pace === ABSENT ? null : pace,
  };
}

/** The fields a best effort's row reads, as the Best Efforts card holds them. */
type BestEffortRowSource = Pick<BestEffortValue, 'label' | 'value' | 'activityId' | 'activity'>;

/** One card's bests as the card draws them. */
interface BestEffortRowsRead<T> {
  /** The efforts with a value, in the order the read gave them. */
  rows: T[];
  /** The labels of the efforts with no value, in the same order. */
  missingLabels: string[];
  /** The valued rows whose activity the device does not hold. */
  notDownloaded: number;
}

/**
 * Splits one card's efforts into what it draws: the valued ones as rows, the
 * labels of the empty ones for a single line, and a count of the valued rows
 * whose activity is not on the device. A row takes its activity only when both
 * the activity and its id are present, so the count uses the same test.
 */
export function bestEffortRows<T extends BestEffortRowSource>(efforts: T[]): BestEffortRowsRead<T> {
  const rows: T[] = [];
  const missingLabels: string[] = [];
  let notDownloaded = 0;
  for (const effort of efforts) {
    if (effort.value === null) {
      missingLabels.push(effort.label);
      continue;
    }
    rows.push(effort);
    if (!(effort.activity && effort.activityId)) notDownloaded += 1;
  }
  return { rows, missingLabels, notDownloaded };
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
