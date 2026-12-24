import type { TFunction } from 'i18next';
import type { HeroStat } from '@/shared/ui';
import type { ActivityRecord, ReplacedClimb } from 'veloqrs';
import { formatElevation, formatHeartRate, formatLoad, formatPower } from '@/shared/format/format';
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
 * spoken by its name rather than the mark. When the engine says the climb is
 * the one the device recorded in place of the corrected figure intervals.icu
 * sent, the stat says so, and both what is drawn and what is spoken name the
 * figure sent. When the device recorded no climb, the figure sent is drawn,
 * credited to intervals.icu, rather than leaving the climb out without a word.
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
  t: TFunction,
  replacedClimb?: ReplacedClimb | null | undefined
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
    climbStat(stats.elevation, isMetric, t, replacedClimb),
    effortStat(activity, t),
  ];
}

function climbStat(
  value: string | null,
  isMetric: boolean,
  t: TFunction,
  replaced: ReplacedClimb | null | undefined
): HeroStat | null {
  if (!replaced) {
    return value == null
      ? null
      : {
          text: t('activity.gainStat', { value }),
          label: `${t('sections.elevationGain')}: ${value}`,
        };
  }
  const sent = replaced.sent != null ? formatElevation(replaced.sent, isMetric) : null;
  if (value == null) {
    return sent == null
      ? null
      : {
          text: t('activity.gainSentNoneRecordedStat', { sent }),
          label: t('activity.gainSentNoneRecordedLabel', { sent }),
        };
  }
  return sent != null
    ? {
        text: t('activity.gainRecordedSentStat', { value, sent }),
        label: t('activity.gainRecordedSentLabel', { value, sent }),
      }
    : {
        text: t('activity.gainRecordedStat', { value }),
        label: t('activity.gainRecordedLabel', { value }),
      };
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
