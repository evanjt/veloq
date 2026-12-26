import type { FeedEmptyState } from './feedEmptyState';

/** What the feed draws in the summary card's place. */
type SummaryCardPhase = 'hidden' | 'skeleton' | 'card';

interface SummaryCardPhaseInput {
  /** Whether the athlete has the card turned on. */
  enabled: boolean;
  /** What the feed draws in place of cards. */
  emptyState: FeedEmptyState;
  /** Whether the first bundle is still expected. */
  bundleLoading: boolean;
  /** Whether a bundle read failed before any had answered. */
  firstReadFailed: boolean;
  /** Whether a source brings fitness or the library already holds it. */
  holdsFitness: boolean;
  /** Whether a search, a sport chip or a date range is narrowing the feed. */
  hasFilter: boolean;
}

/**
 * The card is hidden when there is nothing to put in it: the feed is standing
 * by for a first sync, the engine gave up, or the first bundle read failed. A
 * skeleton promises numbers, so it shows only while a bundle can still arrive.
 * A library with no activities and no fitness has nothing to summarise, so
 * "No activities yet" comes first. A search that matches nothing keeps the card.
 */
export function summaryCardPhase({
  enabled,
  emptyState,
  bundleLoading,
  firstReadFailed,
  holdsFitness,
  hasFilter,
}: SummaryCardPhaseInput): SummaryCardPhase {
  if (!enabled || emptyState === 'standby' || emptyState === 'engineUnavailable') return 'hidden';
  if (bundleLoading && firstReadFailed) return 'hidden';
  if (emptyState === 'empty' && !holdsFitness && !hasFilter) return 'hidden';
  return bundleLoading ? 'skeleton' : 'card';
}
