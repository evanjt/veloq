import type { TFunction } from 'i18next';
import type { HeroStat } from '@/shared/ui';
import type { ActivityRecord, FfiActivitySummary, ReplacedClimb } from 'veloqrs';
import {
  formatAveragePace,
  formatElevation,
  formatHeartRate,
  formatLoad,
  formatPower,
} from '@/shared/format/format';
import { readsAsPace } from '@/shared/activity/activityUtils';
import { toActivityType } from '@/features/routes/light';
import { cardPrimaryStats } from './cardPrimaryStats';

/** The average pace the engine wrote for an activity, in both unit systems. */
export type PaceTexts = Pick<
  FfiActivitySummary,
  'shownAveragePaceMetricText' | 'shownAveragePaceImperialText'
>;

/**
 * The distance, time, climb and effort under an activity's name, with or
 * without a map behind them. Always four slots in that order, null where the
 * activity has none, so a caller can pair each with its test id.
 *
 * The effort is the average power when the activity has one, else the average
 * heart rate, else the training load. A zero is no reading, as a zero distance
 * is no distance. A sport read as a pace leads with its average pace instead,
 * as the engine wrote it, and falls back to heart rate, then load, with no pace.
 * While the engine's summary is still loading (`pace` undefined) that slot
 * stays empty, so the row never shows heart rate and then swaps to pace.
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
    | 'sportType'
  >,
  isMetric: boolean,
  t: TFunction,
  replacedClimb?: ReplacedClimb | null | undefined,
  pace?: PaceTexts | null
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
    paceOrEffort(activity, isMetric, t, pace),
  ];
}

/**
 * The fourth slot. A sport read as a pace shows its average pace, else heart rate, else load, and
 * nothing while the summary is still to come. Every other sport shows power, heart rate, then load.
 */
function paceOrEffort(
  activity: Pick<ActivityRecord, 'sportType' | 'avgPower' | 'avgHr' | 'trainingLoad'>,
  isMetric: boolean,
  t: TFunction,
  pace: PaceTexts | null | undefined
): HeroStat | null {
  const sport = toActivityType(activity.sportType);
  if (!readsAsPace(sport)) return effortStat(activity, t, true);
  if (pace === undefined) return null;
  const text =
    pace &&
    formatAveragePace(sport, isMetric, {
      metricText: pace.shownAveragePaceMetricText,
      imperialText: pace.shownAveragePaceImperialText,
    });
  return text ? labelled(t('activity.averagePace'), text) : effortStat(activity, t, false);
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
  t: TFunction,
  withPower: boolean
): HeroStat | null {
  if (withPower && isReading(activity.avgPower)) {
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
