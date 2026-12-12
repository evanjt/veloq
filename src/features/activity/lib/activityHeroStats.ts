import type { TFunction } from 'i18next';
import type { HeroStat } from '@/shared/ui';
import type { ActivityRecord } from 'veloqrs';
import { formatHeartRate, formatLoad, formatPower } from '@/shared/format/format';
import { cardPrimaryStats } from './cardPrimaryStats';

/**
 * The distance, time, climb and effort under an activity's name, with or
 * without a map behind them. Always four slots in that order, null where the
 * activity has none, so a caller can pair each with its test id.
 *
 * The effort is the average power when the activity has one, else the average
 * heart rate, else the training load. A zero is no reading, as a zero distance
 * is no distance.
 *
 * The climb is drawn with a mark so it never reads as a second distance, and
 * spoken by its name rather than the mark.
 */
export function activityHeroStats(
  activity: Pick<
    ActivityRecord,
    | 'distance'
    | 'movingTime'
    | 'elevationGain'
    | 'streamTypes'
    | 'avgPower'
    | 'avgHr'
    | 'trainingLoad'
  >,
  isMetric: boolean,
  t: TFunction
): [HeroStat | null, HeroStat, HeroStat | null, HeroStat | null] {
  const stats = cardPrimaryStats(
    {
      distance: activity.distance,
      movingTime: activity.movingTime,
      elevationGain: activity.elevationGain,
      hasAltitude: activity.streamTypes.includes('altitude'),
    },
    isMetric
  );
  return [
    stats.distance != null ? labelled(t('activity.distance'), stats.distance) : null,
    labelled(t('activity.duration'), stats.duration),
    stats.elevation != null
      ? {
          text: t('activity.gainStat', { value: stats.elevation }),
          label: `${t('sections.elevationGain')}: ${stats.elevation}`,
        }
      : null,
    effortStat(activity, t),
  ];
}

/** The first of power, heart rate and load the activity carries, each with its unit. */
function effortStat(
  activity: Pick<ActivityRecord, 'avgPower' | 'avgHr' | 'trainingLoad'>,
  t: TFunction
): HeroStat | null {
  if (isReading(activity.avgPower)) {
    return labelled(t('activity.averagePower'), formatPower(activity.avgPower));
  }
  if (isReading(activity.avgHr)) {
    return labelled(t('activity.averageHeartRate'), formatHeartRate(activity.avgHr));
  }
  if (isReading(activity.trainingLoad)) {
    const value = formatLoad(activity.trainingLoad);
    return labelled(t('activity.trainingLoad'), t('activity.loadStat', { value }));
  }
  return null;
}

function isReading(value: number | null | undefined): value is number {
  return value != null && Number.isFinite(value) && value > 0;
}

/** A stat drawn as its value and read with the name of what it is. */
function labelled(name: string, text: string): HeroStat {
  return { text, label: `${name}: ${text}` };
}
