import {
  formatAveragePace,
  formatDistance,
  formatDuration,
  formatElevation,
} from '@/shared/format/format';
import { toActivityType } from '@/features/routes/types';
import type { FfiLayoutBlock } from 'veloqrs';
import type { FeedCard } from '@/types';

interface CardPrimaryStats {
  /** Null when the activity covered no distance, so the slot is left out. */
  distance: string | null;
  duration: string;
  /** Null when the activity carries no climb, so the slot is left out. */
  elevation: string | null;
}

/** What the primary stats are drawn from, in the feed card's terms. */
export type PrimaryStatsInput = Pick<
  FeedCard,
  'distance' | 'movingTime' | 'elevationGain' | 'hasAltitude'
>;

/**
 * The distance, time and climb an activity card and the detail hero print.
 * A zero distance is no distance. A zero climb is a measurement only when the
 * activity has an altitude stream: a flat ride climbed 0 m, a trainer ride or
 * a pool swim has no climb to print.
 */
export function cardPrimaryStats(stats: PrimaryStatsInput, isMetric: boolean): CardPrimaryStats {
  const { distance, elevationGain: gain, hasAltitude } = stats;
  return {
    distance:
      distance != null && Number.isFinite(distance) && distance > 0
        ? formatDistance(distance, isMetric)
        : null,
    duration: formatDuration(stats.movingTime ?? NaN),
    elevation:
      gain != null && Number.isFinite(gain) && (gain > 0 || hasAltitude)
        ? formatElevation(gain, isMetric)
        : null,
  };
}

/** The stats a feed card can draw along its primary row, in their default order. */
export const CARD_STATS = ['distance', 'duration', 'elevation'] as const;

export type CardStat = (typeof CARD_STATS)[number];

function isCardStat(id: string): id is CardStat {
  return (CARD_STATS as readonly string[]).includes(id);
}

/**
 * The stats a feed card draws, in order: the shown ones of the layout the
 * engine read, or every stat in its default order before the read answers.
 */
export function cardStatOrder(layout: readonly FfiLayoutBlock[] | undefined): CardStat[] {
  if (!layout) return [...CARD_STATS];
  return layout
    .filter((block) => block.shown)
    .map((block) => block.id)
    .filter(isCardStat);
}

/**
 * The average pace a feed card draws first on its second row, with its unit, for a sport read as a
 * pace. Null for any other sport and for a card the engine wrote no pace on.
 */
export function cardAveragePace(
  card: Pick<FeedCard, 'sportType' | 'averagePaceMetricText' | 'averagePaceImperialText'>,
  isMetric: boolean
): string | null {
  return formatAveragePace(toActivityType(card.sportType), isMetric, {
    metricText: card.averagePaceMetricText,
    imperialText: card.averagePaceImperialText,
  });
}
