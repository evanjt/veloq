/**
 * What narrows the feed, and the one answer to whether anything does.
 *
 * A name, a sport chip, a distance or a duration range is answered by the
 * engine's search over the whole library, and a date range by its own windowed
 * read. Every filter is additive. Either way the feed is narrowed, so the panel
 * that sets them stays on screen, the count shows and an empty result is the
 * athlete's filter rather than an empty library.
 */

import { FEED_GROUPS, type FeedGroup } from './feedActivityGroups';
import type { FeedRange } from './feedRange';

/** An inclusive span of a measure: metres for distance, moving seconds for duration. */
export interface NumericRange {
  low: number;
  high: number;
}

export interface FeedFilter {
  searchText: string;
  groups: ReadonlySet<FeedGroup>;
  range: FeedRange | null;
  distance: NumericRange | null;
  duration: NumericRange | null;
  /** The library's labels chosen, spelt as it holds them. An activity carrying any one matches. */
  labels: ReadonlySet<string>;
}

/** A name, a sport chip, a distance, a duration or a label is on, so the engine's search read lists the feed. */
export function isFeedSearch({
  searchText,
  groups,
  distance,
  duration,
  labels,
}: Omit<FeedFilter, 'range'>): boolean {
  return (
    searchText.trim().length > 0 ||
    groups.size > 0 ||
    distance !== null ||
    duration !== null ||
    labels.size > 0
  );
}

/** The engine's filter record for the chosen labels, or nothing to send when none is chosen. */
export function feedFilterLabelsQuery({ labels }: Pick<FeedFilter, 'labels'>): {
  filters?: { labels: string[] };
} {
  return labels.size > 0 ? { filters: { labels: [...labels] } } : {};
}

/** The chosen labels with one switched: chosen when it was not, cleared when it was. */
export function toggleFeedLabel(labels: ReadonlySet<string>, label: string): Set<string> {
  const next = new Set(labels);
  if (next.has(label)) next.delete(label);
  else next.add(label);
  return next;
}

/** A search, a sport chip, a distance, a duration or a date range is narrowing the feed. */
export function isFeedFiltered(filter: FeedFilter): boolean {
  return isFeedSearch(filter) || filter.range !== null;
}

/** The span of a measure the library holds, which a bar draws across. */
export interface MeasureBounds {
  min: number;
  max: number;
}

/** The span between a minimum and a maximum, or null while they leave nothing to draw a bar across. */
export function measureBounds(min?: number, max?: number): MeasureBounds | null {
  return min !== undefined && max !== undefined && max > min ? { min, max } : null;
}

/**
 * The range two handles name over the library's span, or null while both rest
 * on its ends, which is no filter at all.
 */
export function numericRangeFor(
  low: number,
  high: number,
  bounds: MeasureBounds
): NumericRange | null {
  if (low <= bounds.min && high >= bounds.max) return null;
  return { low, high };
}

/**
 * A range set under one span, fitted to another. The same range comes back
 * when it already fits or there is no span to fit, and null when it lies
 * wholly outside the new span, where nothing could pass it.
 */
export function clampNumericRange(
  range: NumericRange | null,
  bounds: MeasureBounds | null
): NumericRange | null {
  if (!range || !bounds) return range;
  if (range.low >= bounds.min && range.high <= bounds.max) return range;
  if (range.high < bounds.min || range.low > bounds.max) return null;
  return { low: Math.max(range.low, bounds.min), high: Math.min(range.high, bounds.max) };
}

/** The engine's inclusive bounds on a feed read: metres and moving seconds. */
export interface FeedSizeBounds {
  minDistance?: number;
  maxDistance?: number;
  minMovingTime?: number;
  maxMovingTime?: number;
}

export function feedFilterBoundsQuery({
  distance,
  duration,
}: Pick<FeedFilter, 'distance' | 'duration'>): FeedSizeBounds {
  return {
    ...(distance && { minDistance: distance.low, maxDistance: distance.high }),
    ...(duration && { minMovingTime: duration.low, maxMovingTime: duration.high }),
  };
}

type FeedFilterChipKind = 'date' | 'distance' | 'duration' | 'sport' | 'label' | 'name';

export interface FeedFilterChip {
  kind: FeedFilterChipKind;
  label: string;
  /** The sport a sport chip names, so its cross clears that sport alone. */
  group?: FeedGroup;
  /** The label a label chip names, so its cross clears that label alone. */
  value?: string;
}

interface ChipFormat {
  date: (range: FeedRange) => string;
  distance: (range: NumericRange) => string;
  duration: (range: NumericRange) => string;
  sport: (group: FeedGroup) => string;
}

/**
 * The chips naming what is set, in the order the collapsed row shows them: date,
 * distance, duration, each sport, each label, then the name. A filter that is not set has none.
 */
export function feedFilterChips(filter: FeedFilter, format: ChipFormat): FeedFilterChip[] {
  const name = filter.searchText.trim();
  return [
    ...(filter.range ? [{ kind: 'date' as const, label: format.date(filter.range) }] : []),
    ...(filter.distance
      ? [{ kind: 'distance' as const, label: format.distance(filter.distance) }]
      : []),
    ...(filter.duration
      ? [{ kind: 'duration' as const, label: format.duration(filter.duration) }]
      : []),
    ...FEED_GROUPS.filter((group) => filter.groups.has(group)).map((group) => ({
      kind: 'sport' as const,
      label: format.sport(group),
      group,
    })),
    ...[...filter.labels].map((label) => ({
      kind: 'label' as const,
      label,
      value: label,
    })),
    ...(name ? [{ kind: 'name' as const, label: name }] : []),
  ];
}
