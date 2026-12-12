import type { SectionStandingCounts } from './activityCardA11yLabel';

/** The one section badge a feed card draws, and the count it shows. */
interface FeedSectionBadge {
  kind: 'pr' | 'faster';
  count: number;
}

/**
 * The single section badge a feed card draws: the record count when a section
 * set a record, otherwise the faster count, and null when neither is above
 * zero. The slower count is left to the chip's spoken label and to the Sections
 * tab the chip opens.
 */
export function feedSectionBadge(
  counts: SectionStandingCounts | undefined
): FeedSectionBadge | null {
  if (!counts) return null;
  if (counts.prs > 0) return { kind: 'pr', count: counts.prs };
  if (counts.faster > 0) return { kind: 'faster', count: counts.faster };
  return null;
}
