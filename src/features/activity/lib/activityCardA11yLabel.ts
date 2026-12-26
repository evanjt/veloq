/**
 * What a screen reader hears for a feed card.
 *
 * The card is one pressable element, so its label stands in for everything it
 * draws: the name, the date, the headline figures, the secondary stats with
 * their units, the section PR and trend counts and the route
 * chip. Each part is the figure the card draws: a clock-style duration and an
 * abbreviated distance or climb are said through their spoken twins, which
 * reach the same quantity through the same arithmetic, and the rest is the
 * string the card draws, so the spoken card and the drawn card cannot disagree.
 */

import type { TFunction } from 'i18next';

import {
  formatCalories,
  formatHeartRate,
  formatPower,
  formatRelativeDateTime,
  formatTemperature,
  formatLoad,
} from '@/shared/format/format';
import { spokenDistance, spokenDuration, spokenElevation } from '@/shared/format/spoken';
import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import type { FeedCard } from '@/types';
import { CARD_STATS, cardAveragePace, cardPrimaryStats, type CardStat } from './cardPrimaryStats';

/** The standings the engine counts over an activity's sections, one per card. */
export interface SectionStandingCounts {
  sections: number;
  prs: number;
  faster: number;
  slower: number;
  /** A record the `prs` count holds is recent, so the section pill shines. */
  hasRecentPr?: boolean | undefined;
}

export interface ActivityCardSpeech {
  activity: FeedCard;
  isMetric: boolean;
  sectionCounts?: SectionStandingCounts | undefined;
  routeHighlight?:
    | {
        isPr: boolean;
        trend: number;
        timeDeltaSeconds?: number | null | undefined;
        prImprovementSeconds?: number | null | undefined;
      }
    | undefined;
  /** The stats the card draws along its primary row, in order. Absent is every one. */
  statOrder?: readonly CardStat[] | undefined;
  /** The source the card names beside its date. */
  sourceName?: string | null | undefined;
}

/**
 * The secondary stats the feed card draws, each with its name: average pace for
 * a sport read as a pace, then load, heart rate and power. The formatters carry
 * the unit, so it is not added again.
 */
export function activitySecondaryStatLabels(
  activity: FeedCard,
  isMetric: boolean,
  t: TFunction
): string[] {
  const labels: string[] = [];
  const pace = cardAveragePace(activity, isMetric);
  if (pace) labels.push(`${t('activity.averagePace')}: ${pace}`);
  if (activity.trainingLoad) {
    labels.push(`${t('metrics.trainingLoad')}: ${formatLoad(activity.trainingLoad)}`);
  }
  if (activity.avgHr) {
    labels.push(`${t('activity.heartRate')}: ${formatHeartRate(activity.avgHr)}`);
  }
  if (activity.avgPower) {
    labels.push(`${t('activity.power')}: ${formatPower(activity.avgPower)}`);
  }
  return labels;
}

/**
 * The calories and temperature the strength card draws beside its stats. The
 * feed card draws neither, so it does not speak them.
 */
export function activityEnergyAndWeatherLabels(
  activity: FeedCard,
  isMetric: boolean,
  t: TFunction
): string[] {
  const labels: string[] = [];
  if (activity.calories) {
    labels.push(`${t('activity.calories')}: ${formatCalories(activity.calories)}`);
  }
  if (activity.hasWeather && activity.averageWeatherTemp != null) {
    labels.push(
      `${t('activity.stats.temperature')}: ${formatTemperature(activity.averageWeatherTemp, isMetric)}`
    );
  }
  return labels;
}

export function activityCardA11yLabel(speech: ActivityCardSpeech, t: TFunction): string {
  const { activity, isMetric, sectionCounts, routeHighlight } = speech;
  // A slot the card leaves out is not spoken either, and the rest are spoken
  // in the order they are drawn.
  const drawn = cardPrimaryStats(activity, isMetric);
  const spoken: Record<CardStat, string | null> = {
    distance: drawn.distance != null ? spokenDistance(activity.distance, isMetric) : null,
    duration: spokenDuration(activity.movingTime),
    elevation: drawn.elevation != null ? spokenElevation(activity.elevationGain, isMetric) : null,
  };
  const stats = (speech.statOrder ?? CARD_STATS).map((name) => spoken[name]);

  const prCount = sectionCounts?.prs ?? 0;
  const faster = sectionCounts?.faster ?? 0;
  const slower = sectionCounts?.slower ?? 0;

  return composeAccessibilityLabel(
    activity.name,
    formatRelativeDateTime(activity.startDateLocal),
    speech.sourceName,
    ...stats,
    ...activitySecondaryStatLabels(activity, isMetric, t),
    prCount > 0 && t('a11y.prs', { n: prCount }),
    faster > 0 && t('a11y.faster', { n: faster }),
    slower > 0 && t('a11y.slower', { n: slower }),
    routeChipSpeech(routeHighlight, t)
  );
}

/** What the route chip says: a PR and its margin, or how far off the PR the ride was. */
export function routeChipSpeech(
  route: ActivityCardSpeech['routeHighlight'],
  t: TFunction
): string | null {
  if (!route) return null;
  if (route.isPr) {
    const gain = route.prImprovementSeconds;
    return gain != null && Math.round(gain) > 0
      ? t('a11y.prImprovement', { delta: spokenDuration(Math.round(gain)) })
      : t('a11y.personalRecord');
  }
  if (route.timeDeltaSeconds != null && route.timeDeltaSeconds > 0) {
    return t('a11y.offPr', { delta: spokenDuration(Math.round(route.timeDeltaSeconds)) });
  }
  return null;
}
