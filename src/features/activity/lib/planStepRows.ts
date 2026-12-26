import type { TFunction } from 'i18next';
import {
  FfiTargetMetric,
  type FfiStepAverage,
  type FfiStepRow,
  type FfiWeekPlanStep,
} from 'veloqrs';
import { formatFfiTarget } from '@/features/recording/light';
import {
  formatDistance,
  formatDurationHuman,
  formatHeartRate,
  formatPower,
  formatSpeed,
} from '@/shared/format/format';
import { paceUnitLabel, swimPaceUnitLabel } from '@/shared/format/paceUnits';
import { ABSENT } from '@/shared/format/absent';

/** One step of the page's list, worded: what it was, what it planned and what was done. */
interface PlanStepLine {
  key: string;
  title: string;
  planned: string;
  done: string;
}

function averageText(
  metric: FfiTargetMetric,
  average: FfiStepAverage,
  isMetric: boolean,
  swim: boolean
): string {
  const value = average.value;
  if (value == null) return ABSENT;
  if (metric === FfiTargetMetric.Power) return formatPower(value);
  if (metric === FfiTargetMetric.HeartRate) return formatHeartRate(value);
  const pace = isMetric ? average.paceMetricText : average.paceImperialText;
  // A sport read as a speed has no pace text, and its speed is shown instead.
  if (pace == null) return formatSpeed(value, isMetric);
  return `${pace} ${swim ? swimPaceUnitLabel(isMetric) : paceUnitLabel(isMetric)}`;
}

/**
 * The engine's step rows in words. Planned is the step's length and its targets as the plan wrote
 * them, done is how long the step lasted and the plain average in each target's measure. A step
 * the recording never reached says so, and nothing is compared.
 */
export function planStepLines(
  rows: readonly FfiStepRow[],
  t: TFunction,
  isMetric: boolean,
  swim: boolean
): PlanStepLine[] {
  return rows.map((row, index) => {
    const title =
      row.text.trim() ||
      (row.rest
        ? t('activityDetail.planSteps.recovery')
        : t('activityDetail.planSteps.step', { number: index + 1 }));
    const length =
      row.plannedMetres != null
        ? formatDistance(row.plannedMetres, isMetric)
        : row.plannedSeconds != null
          ? formatDurationHuman(row.plannedSeconds)
          : null;
    const planned = [length, ...row.targets.map(formatFfiTarget)].filter(
      (part): part is string => !!part
    );
    let done: string;
    if (!row.reached) {
      done = t('activityDetail.planSteps.notReached');
    } else {
      const parts = [
        row.doneSeconds != null ? formatDurationHuman(row.doneSeconds) : ABSENT,
        ...row.targets.map((target, i) => {
          const average = row.doneAverages[i];
          return average ? averageText(target.metric, average, isMetric, swim) : ABSENT;
        }),
      ];
      done = parts.join(' · ');
    }
    return {
      key: `${index}`,
      title,
      planned: planned.length > 0 ? planned.join(' · ') : ABSENT,
      done,
    };
  });
}

/** One planned step of an activity that kept no step log: what it was and how long it ran. */
interface PlannedStepLine {
  key: string;
  title: string;
  length: string;
}

/** The entry's planned steps in words. Nothing is lined up with the activity's laps. */
export function plannedStepLines(
  steps: readonly FfiWeekPlanStep[],
  t: TFunction,
  isMetric: boolean
): PlannedStepLine[] {
  return steps.map((step, index) => ({
    key: `${index}`,
    title:
      step.text.trim() ||
      (step.rest
        ? t('activityDetail.planSteps.recovery')
        : t('activityDetail.planSteps.step', { number: index + 1 })),
    length:
      step.metres != null
        ? formatDistance(step.metres, isMetric)
        : step.seconds != null
          ? formatDurationHuman(step.seconds)
          : ABSENT,
  }));
}
