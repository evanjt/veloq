/**
 * The stat cards on the activity detail screen: training load, speed or pace,
 * heart rate, cadence, energy, conditions, form and power.
 *
 * Each card carries a context line under its value. A metric with no data is
 * left out rather than shown empty, so two activities rarely carry the same
 * set of cards.
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { readsAsPace } from '@/shared/activity/activityUtils';
import {
  formatCalorieRate,
  formatCalories,
  formatDuration,
  formatHeartRate,
  formatHrv,
  formatLoad,
  formatPower,
  formatSpeed,
  formatSportSpeedText,
  formatTemperature,
} from '@/shared/format/format';
import { formZoneLabel } from '@/features/fitness';
import { ABSENT } from '@/shared/format/absent';
import { METRIC_PRESENTATION } from '@/shared/format/metricPresentation';
import { figuresWorkedOutHere } from './figureOrigin';
import { cadenceUnitLabel } from '@/features/activity/lib/cadenceUnit';
import { loadStatGroups, needsIntervalsRow } from '@/features/activity/lib/loadStatDetails';
import { toActivityType, type WellnessData } from '@/types';
import {
  FfiMaxHrSource,
  type ActivityFitnessImpact,
  type ActivityFitnessStep,
  type FfiActivityHeldBack,
  type ActivityRecord,
  type ActivitySummary,
} from 'veloqrs';
import type { StatDetail } from './types';
import type { ActivityNewGround } from '../../hooks/useActivitySectionHighlights';
import { FEELS_LIKE_THRESHOLD } from '../../lib/weather';
import { useLibraryOrigin } from '@/shared/app/source/useLibraryOrigin';
import { formatDecimal, formatPercent } from '@/shared/format';

// Explanation keys for each metric - educational, not interpretive
const METRIC_EXPLANATION_KEYS: Record<string, string> = {
  'Training Load': 'activity.explanations.trainingLoad',
  'Heart Rate': 'activity.explanations.heartRate',
  Speed: 'activity.explanations.speed',
  Pace: 'activity.explanations.pace',
  Cadence: 'activity.explanations.cadence',
  Energy: 'activity.explanations.energy',
  Conditions: 'activity.explanations.conditions',
  'Your Form': 'activity.explanations.yourForm',
  Power: 'activity.explanations.power',
};

interface UseActivityStatsOptions {
  activity: ActivityRecord;
  wellness?: WellnessData | null | undefined;
  /**
   * The athlete's unit system, for temperature and wind. Required, so a caller
   * that forgets it is a type error rather than a metric card.
   */
  isMetric: boolean;
  /**
   * The max HR the zones chart divides by, from the detail screen read. Without
   * one the heart rate card carries no percent of max.
   */
  maxHR?: number | undefined;
  /**
   * Where `maxHR` came from. A percent against the engine's default is named
   * as one, so it never reads as the athlete's own.
   */
  maxHrSource?: FfiMaxHrSource | undefined;
  fitnessImpact?: ActivityFitnessImpact | null | undefined;
  /**
   * The eFTP step the ride caused, from the detail screen read: the figures the
   * push states. The power card's context line states it; without one it names
   * the maximum power.
   */
  fitnessStep?: ActivityFitnessStep | null | undefined;
  /** Tile coverage against earlier activities; the card is left out without it. */
  newGround?: ActivityNewGround | undefined;
  /**
   * The summary the detail read took from the stored activity: speed, times and
   * cadence. The cards it feeds are left out until the read lands.
   */
  summary?: ActivitySummary | undefined;
  /**
   * The hold on the ride, when intervals.icu holds it and does not serve it. Its
   * training load tile is then left out, never drawn as a zero or as not shared.
   */
  heldBack?: FfiActivityHeldBack | null | undefined;
  /**
   * Who worked the ride's figures out, from the detail screen read; undefined until it
   * answers. A ride Veloq scored says so. Strain, heart rate recovery and weather come
   * only from intervals.icu, so a ride it has served nothing for is named as missing
   * them, whichever source is signed in.
   */
  origins?: { figuresComputedHere: boolean; serverFigures: boolean } | null | undefined;
  /**
   * The FTP Veloq estimated, when that estimate judged the ride's load. The load
   * explanation names it; a ride a set figure judged carries none.
   */
  estimatedFtp?: number | undefined;
}

interface UseActivityStatsResult {
  stats: StatDetail[];
}

/** A power change with its sign, in the unit system the card uses. */
function signedPower(change: number): string {
  return `${change < 0 ? '-' : '+'}${formatPower(Math.abs(change))}`;
}

export function useActivityStats({
  activity,
  wellness,
  isMetric,
  maxHR,
  maxHrSource,
  fitnessImpact,
  fitnessStep,
  newGround,
  summary,
  heldBack,
  origins,
  estimatedFtp,
}: UseActivityStatsOptions): UseActivityStatsResult {
  const { t } = useTranslation();
  const workedOutHere = figuresWorkedOutHere(origins);
  // The load explanation follows who scored the ride. A ride with no server figures
  // that Veloq did not score is intervals.icu's only in a library connected to it.
  const intervalsConnected = useLibraryOrigin().intervals;
  const loadFromIntervals = !workedOutHere && (origins?.serverFigures || intervalsConnected);
  const unserved = origins?.serverFigures === false;

  // Build insightful stats (memoized to prevent rebuild on every render)
  const stats = useMemo(() => {
    const result: StatDetail[] = [];
    const held = heldBack != null;
    const loadServed = !held && activity.trainingLoad != null && activity.trainingLoad > 0;

    // Training Load with context. A held ride has no load to show, so it draws no
    // tile; the notice on the ride says it is not shared.
    if (loadServed) {
      const load = activity.trainingLoad ?? 0;
      // The intensity factor is stated, never graded: a band word or a colour
      // per band would be a judgement the data source does not make.
      const intensity = activity.intensity;

      result.push({
        title: t('metrics.trainingLoad'),
        kind: 'load',
        value: formatLoad(load),
        icon: METRIC_PRESENTATION.load.icon,
        context:
          intensity == null
            ? undefined
            : t('activity.stats.intensityContext', { percent: formatPercent(intensity, 0) }),
        explanation: [
          t(
            (loadFromIntervals
              ? METRIC_EXPLANATION_KEYS['Training Load']
              : 'activity.explanations.trainingLoadVeloq') as never
          ),
          ...(estimatedFtp == null
            ? []
            : [
                t('activity.explanations.loadJudgedByEstimate', {
                  ftp: formatDecimal(estimatedFtp, 0),
                }),
              ]),
        ].join('\n\n'),
        provenance: workedOutHere ? t('activity.provenance.veloqNumbers') : undefined,
        groups: loadStatGroups(
          {
            wellness,
            fitnessImpact,
            trimp: activity.trimp,
            strainScore: activity.strainScore,
            unservedRide: unserved,
          },
          t
        ),
      });
    }

    // A day's form, HRV and sleep ride in the Load tile when there is a load. With
    // none, they head a tile of their own so wellness is never dropped.
    const hasForm = wellness?.ctl != null && wellness?.atl != null;
    if (!loadServed && (hasForm || fitnessImpact)) {
      const formZone = wellness?.formZone;
      result.push({
        title: t('metrics.trainingLoad'),
        kind: 'load',
        value: hasForm ? (wellness?.formText ?? '') : '',
        icon: METRIC_PRESENTATION.load.icon,
        context: formZone ? formZoneLabel(formZone) : undefined,
        explanation: t(METRIC_EXPLANATION_KEYS['Your Form'] as never),
        groups: loadStatGroups({ wellness, fitnessImpact }, t),
      });
    }

    // What it measures is tile coverage, so the card says that and never
    // metres of new road.
    if (newGround) {
      result.push({
        title: t('activity.stats.newGround'),
        kind: 'newGround',
        // Floored, so a ride one tile short of entirely new does not read 100%.
        value: formatPercent(Math.floor(newGround.fraction * 100)),
        icon: 'compass-outline',
        context: t('activity.stats.newGroundContext'),
        explanation: t('activity.explanations.newGround'),
        details: [
          { label: t('activity.stats.newGroundTiles'), value: `${newGround.tiles}` },
          { label: t('activity.stats.newGroundNewTiles'), value: `${newGround.newTiles}` },
        ],
      });
    }

    // Speed, or pace for a sport read in pace. The engine reads both from the
    // stored summary, so a ride whose streams were never fetched still shows
    // them. Its average is distance over moving time, as the chart line and the
    // recording review read it; the stored figure is often over elapsed time.
    const avgSpeed = summary?.shownAverageSpeed;
    if (avgSpeed != null) {
      const maxSpeed = summary?.maxSpeed;
      const sport = toActivityType(activity.sportType);
      const metric = readsAsPace(sport) ? 'Pace' : 'Speed';
      const formatted = (speed: number, metricText?: string, imperialText?: string) =>
        formatSportSpeedText(speed, sport, isMetric, { metricText, imperialText });
      const average = formatted(
        avgSpeed,
        summary?.shownAveragePaceMetricText,
        summary?.shownAveragePaceImperialText
      );
      const max =
        maxSpeed == null
          ? undefined
          : formatted(maxSpeed, summary?.maxPaceMetricText, summary?.maxPaceImperialText);
      result.push({
        title: metric === 'Speed' ? t('activity.stats.speed') : t('activity.stats.pace'),
        kind: 'speed',
        value: average,
        icon: 'speedometer',
        stream: metric === 'Speed' ? 'speed' : 'pace',
        context: max == null ? undefined : t('activity.stats.max', { value: max }),
        explanation: t(METRIC_EXPLANATION_KEYS[metric] as never),
        details: [
          { label: t('activity.stats.average'), value: average },
          max == null ? null : { label: t('activity.stats.maxLabel'), value: max },
          summary?.movingTime == null
            ? null
            : {
                label: t('activity.stats.movingTime'),
                value: formatDuration(summary.movingTime),
              },
          summary?.elapsedTime == null
            ? null
            : {
                label: t('activity.stats.elapsedTime'),
                value: formatDuration(summary.elapsedTime),
              },
        ].filter(Boolean) as { label: string; value: string }[],
      });
    }

    // Heart Rate with % of max context
    const avgHRValue = activity.avgHr;
    const maxHRValue = activity.maxHr;
    if (avgHRValue) {
      const hrPercent = maxHR ? Math.round((avgHRValue / maxHR) * 100) : null;
      const ownMax =
        maxHrSource === FfiMaxHrSource.ActivityZones ||
        maxHrSource === FfiMaxHrSource.AthleteSet ||
        maxHrSource === FfiMaxHrSource.SportSettings ||
        maxHrSource === FfiMaxHrSource.File ||
        maxHrSource === FfiMaxHrSource.Connector;

      result.push({
        title: t('activity.heartRate'),
        kind: 'heartrate',
        value: `${Math.round(avgHRValue)}`,
        unit: t('units.bpm'),
        icon: METRIC_PRESENTATION.heartRate.icon,
        stream: 'heartrate',
        context:
          hrPercent === null
            ? undefined
            : ownMax
              ? t('activity.stats.percentOfMaxHR', { percent: formatPercent(hrPercent, 0) })
              : t('activity.stats.percentOfDefaultMaxHR', {
                  percent: formatPercent(hrPercent, 0),
                }),
        explanation: t(METRIC_EXPLANATION_KEYS['Heart Rate'] as never),
        details: [
          {
            label: t('activity.stats.average'),
            value: formatHeartRate(avgHRValue),
          },
          maxHRValue
            ? {
                label: t('activity.stats.maxLabel'),
                value: formatHeartRate(maxHRValue),
              }
            : null,
          hrPercent === null
            ? null
            : {
                label: ownMax
                  ? t('activity.stats.percentOfMaxHRLabel')
                  : t('activity.stats.percentOfDefaultMaxHRLabel', { value: maxHR }),
                value: formatPercent(hrPercent),
              },
          activity.hrRecovery != null
            ? {
                label: t('activity.stats.hrRecovery'),
                value: t('activity.stats.bpmDrop', {
                  value: activity.hrRecovery,
                }),
              }
            : unserved
              ? needsIntervalsRow(t('activity.stats.hrRecovery'), t)
              : null,
          wellness?.restingHR
            ? {
                label: t('activity.stats.restingHRThatDay'),
                value: formatHeartRate(wellness.restingHR),
              }
            : null,
          wellness?.hrv
            ? {
                label: t('activity.stats.hrvThatDay'),
                value: formatHrv(wellness.hrv),
              }
            : null,
        ].filter(Boolean) as { label: string; value: string }[],
      });
    }

    // Cadence comes in the unit the engine gives the sport's cadence in.
    const cadence = summary?.averageCadence;
    if (summary && cadence != null) {
      const cadenceUnit =
        cadenceUnitLabel(summary.cadenceUnit) === 'rpm' ? t('units.rpm') : t('units.spm');
      result.push({
        title: t('activity.stats.cadence'),
        kind: 'cadence',
        value: `${Math.round(cadence)}`,
        unit: cadenceUnit,
        icon: 'rotate-3d',
        stream: 'cadence',
        explanation: t(METRIC_EXPLANATION_KEYS['Cadence'] as never),
        details: [
          { label: t('activity.stats.average'), value: `${Math.round(cadence)} ${cadenceUnit}` },
        ],
      });
    }

    // Calories
    if (activity.calories && activity.calories > 0) {
      // moving_time can be 0 (manual indoor entries), so gate the burn rate to
      // avoid rendering "Infinity kcal/h".
      const burnRate =
        activity.movingTime > 0
          ? formatCalorieRate((activity.calories / activity.movingTime) * 3600)
          : undefined;
      result.push({
        title: t('activity.stats.energy'),
        kind: 'energy',
        value: `${Math.round(activity.calories)}`,
        unit: t('units.kcal'),
        icon: METRIC_PRESENTATION.energy.icon,
        context: burnRate,
        explanation: t(METRIC_EXPLANATION_KEYS['Energy'] as never),
        details: [
          {
            label: t('activity.stats.caloriesBurned'),
            value: formatCalories(activity.calories),
          },
          {
            label: t('activity.stats.movingTime'),
            value: formatDuration(activity.movingTime),
          },
          ...(summary?.elapsedTime != null
            ? [
                {
                  label: t('activity.stats.elapsedTime'),
                  value: formatDuration(summary.elapsedTime),
                },
              ]
            : []),
          ...(burnRate ? [{ label: t('activity.stats.burnRate'), value: burnRate }] : []),
        ],
      });
    }

    // Temperature/Conditions
    const temp = activity.weatherTemp ?? activity.sensorTemp;
    if (temp != null) {
      // Build context from available weather data
      const conditionParts: string[] = [];
      const feelsLike = activity.feelsLike;
      if (feelsLike != null && Math.abs(feelsLike - temp) >= FEELS_LIKE_THRESHOLD) {
        conditionParts.push(
          t('activity.stats.feelsLike', {
            temp: formatTemperature(feelsLike, isMetric),
          })
        );
      }
      if (activity.windSpeed != null && activity.windSpeed > 2) {
        conditionParts.push(
          t('activity.stats.windSpeed', {
            speed: formatSpeed(activity.windSpeed, isMetric),
          })
        );
      }
      const contextStr =
        conditionParts.length > 0
          ? conditionParts.join(', ')
          : activity.hasWeather
            ? t('activity.stats.weatherData')
            : t('activity.stats.deviceSensor');

      result.push({
        title: t('activity.stats.conditions'),
        kind: 'conditions',
        value: formatTemperature(temp, isMetric),
        icon: activity.hasWeather ? 'weather-partly-cloudy' : 'thermometer',
        context: contextStr,
        explanation: t(METRIC_EXPLANATION_KEYS['Conditions'] as never),
        details: [
          {
            label: t('activity.stats.temperature'),
            value: formatTemperature(temp, isMetric),
          },
          feelsLike != null
            ? {
                label: t('activity.stats.feelsLikeLabel'),
                value: formatTemperature(feelsLike, isMetric),
              }
            : null,
          activity.windSpeed != null
            ? {
                label: t('activity.stats.wind'),
                value: formatSpeed(activity.windSpeed, isMetric),
              }
            : unserved && !activity.hasWeather
              ? needsIntervalsRow(t('activity.stats.conditions'), t)
              : null,
        ].filter(Boolean) as { label: string; value: string }[],
      });
    }

    // A ride intervals.icu served nothing for carries no weather, so the card names where it comes from.
    if (unserved && temp == null && !activity.hasWeather) {
      result.push({
        title: t('activity.stats.conditions'),
        kind: 'conditions',
        value: ABSENT,
        icon: 'weather-partly-cloudy',
        explanation: t(METRIC_EXPLANATION_KEYS['Conditions'] as never),
        details: [needsIntervalsRow(t('activity.stats.conditions'), t)],
      });
    }

    // Power - Average watts (includes eFTP, decoupling, efficiency in details)
    const avgPower = activity.avgPower;
    if (avgPower && avgPower > 0) {
      const eftp = activity.eftp;
      const decoupling = activity.decoupling;
      result.push({
        title: t('activity.power'),
        kind: 'power',
        value: `${Math.round(avgPower)}`,
        unit: t('units.watts'),
        icon: METRIC_PRESENTATION.power.icon,
        stream: 'power',
        context: fitnessStep
          ? t('activity.stats.eftpStepContext', {
              after: formatPower(fitnessStep.after),
              change: signedPower(fitnessStep.after - fitnessStep.before),
            })
          : activity.maxPower
            ? t('activity.stats.max', { value: formatPower(activity.maxPower) })
            : undefined,
        explanation: eftp
          ? t('common.sentencePair', {
              first: t(METRIC_EXPLANATION_KEYS['Power'] as never),
              second: t('activity.explanations.activityEftp'),
            })
          : t(METRIC_EXPLANATION_KEYS['Power'] as never),
        details: [
          {
            label: t('activity.stats.average'),
            value: formatPower(avgPower),
          },
          activity.maxPower
            ? {
                label: t('activity.stats.maxLabel'),
                value: formatPower(activity.maxPower),
              }
            : null,
          activity.ftp
            ? {
                label: t('activity.stats.percentOfFTP'),
                value: formatPercent(Math.round((avgPower / activity.ftp) * 100)),
              }
            : null,
          eftp
            ? {
                label: t('activity.stats.eftpEstimated'),
                value: formatPower(eftp),
              }
            : null,
          activity.efficiencyFactor
            ? {
                label: t('activity.stats.efficiencyFactor'),
                value: formatDecimal(activity.efficiencyFactor, 2),
              }
            : null,
          decoupling != null
            ? {
                label: t('activity.stats.decoupling'),
                value: formatPercent(decoupling, 1),
              }
            : null,
        ].filter(Boolean) as { label: string; value: string }[],
      });
    }

    return result;
  }, [
    activity,
    wellness,
    fitnessImpact,
    fitnessStep,
    newGround,
    summary,
    heldBack,
    t,
    isMetric,
    maxHR,
    maxHrSource,
    unserved,
    workedOutHere,
    loadFromIntervals,
    estimatedFtp,
  ]);

  return { stats };
}
