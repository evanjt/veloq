/**
 * What narrows the feed, and the one answer to whether anything does.
 *
 * A name, a sport chip, a distance, a duration, a label or an import run is
 * answered by the engine's search over the whole library, and a date range by
 * its own windowed read. Every filter is additive. Either way the feed is
 * narrowed, so the panel that sets them stays on screen, the count shows and an
 * empty result is the athlete's filter rather than an empty library.
 */

import { FfiFeedFigure } from 'veloqrs';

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
  /** Metres climbed in all. */
  climb: NumericRange | null;
  /** Metres climbed per kilometre travelled. An activity under a kilometre has none. */
  climbPerKm: NumericRange | null;
  /** The library's labels chosen, spelt as it holds them. An activity carrying any one matches. */
  labels: ReadonlySet<string>;
  /** The import run the feed is narrowed to, by its id. Set from a link, never from the panel. */
  importRun: number | null;
}

/**
 * A name, a sport chip, a distance, a duration, a label or an import run is on, so the engine's
 * search read lists the feed.
 */
export function isFeedSearch({
  searchText,
  groups,
  distance,
  duration,
  climb,
  climbPerKm,
  labels,
  importRun,
}: Omit<FeedFilter, 'range'>): boolean {
  return (
    searchText.trim().length > 0 ||
    groups.size > 0 ||
    distance !== null ||
    duration !== null ||
    climb !== null ||
    climbPerKm !== null ||
    labels.size > 0 ||
    importRun !== null
  );
}

/** An inclusive bound on one stored figure, as the engine's filter record takes it. */
interface FeedFigureBound {
  figure: FfiFeedFigure;
  min: number;
  max: number;
}

/**
 * The engine's filter record for the chosen labels and import run, or nothing to
 * send when neither is chosen.
 */
export function feedFilterEngineQuery({
  labels,
  importRun,
  climb,
  climbPerKm,
}: Pick<FeedFilter, 'labels' | 'importRun' | 'climb' | 'climbPerKm'>): {
  filters?: { labels?: string[]; importRun?: number; figures?: FeedFigureBound[] };
} {
  const figures: FeedFigureBound[] = [
    ...(climb ? [{ figure: FfiFeedFigure.Climb, min: climb.low, max: climb.high }] : []),
    ...(climbPerKm
      ? [{ figure: FfiFeedFigure.ClimbPerKm, min: climbPerKm.low, max: climbPerKm.high }]
      : []),
  ];
  const filters = {
    ...(labels.size > 0 && { labels: [...labels] }),
    ...(importRun !== null && { importRun }),
    ...(figures.length > 0 && { figures }),
  };
  return Object.keys(filters).length > 0 ? { filters } : {};
}

/**
 * The import run a route parameter names, or null when it is absent or is not a run id. Ids
 * start at 1, so 0, a sign, a fraction and any text are all no run.
 */
export function importRunFromParam(value: string | undefined): number | null {
  return value !== undefined && /^[1-9]\d*$/.test(value) ? Number(value) : null;
}

/** The chosen labels with one switched: chosen when it was not, cleared when it was. */
export function toggleFeedLabel(labels: ReadonlySet<string>, label: string): Set<string> {
  const next = new Set(labels);
  if (next.has(label)) next.delete(label);
  else next.add(label);
  return next;
}

/** A search, a sport chip, a size, a climb or a date range is narrowing the feed. */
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

type FeedFilterChipKind =
  'import' | 'date' | 'distance' | 'duration' | 'climb' | 'climbPerKm' | 'sport' | 'label' | 'name';

export interface FeedFilterChip {
  kind: FeedFilterChipKind;
  label: string;
  /** The sport a sport chip names, so its cross clears that sport alone. */
  group?: FeedGroup;
  /** The label a label chip names, so its cross clears that label alone. */
  value?: string;
}

interface ChipFormat {
  importRun: () => string;
  date: (range: FeedRange) => string;
  distance: (range: NumericRange) => string;
  duration: (range: NumericRange) => string;
  climb: (range: NumericRange) => string;
  climbPerKm: (range: NumericRange) => string;
  sport: (group: FeedGroup) => string;
}

/**
 * The chips naming what is set, in the order the collapsed row shows them: the
 * import run, date, distance, duration, each sport, each label, then the name. A
 * filter that is not set has none.
 */
export function feedFilterChips(filter: FeedFilter, format: ChipFormat): FeedFilterChip[] {
  const name = filter.searchText.trim();
  return [
    ...(filter.importRun !== null ? [{ kind: 'import' as const, label: format.importRun() }] : []),
    ...(filter.range ? [{ kind: 'date' as const, label: format.date(filter.range) }] : []),
    ...(filter.distance
      ? [{ kind: 'distance' as const, label: format.distance(filter.distance) }]
      : []),
    ...(filter.duration
      ? [{ kind: 'duration' as const, label: format.duration(filter.duration) }]
      : []),
    ...(filter.climb ? [{ kind: 'climb' as const, label: format.climb(filter.climb) }] : []),
    ...(filter.climbPerKm
      ? [{ kind: 'climbPerKm' as const, label: format.climbPerKm(filter.climbPerKm) }]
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

/** The span of the climb and the climb per km the library holds, from the engine's figure bounds. */
export function climbBoundsOf(
  figures: readonly { figure: FfiFeedFigure; min: number; max: number }[] | undefined
): { climb: MeasureBounds | null; climbPerKm: MeasureBounds | null } {
  const of = (figure: FfiFeedFigure) => {
    const found = figures?.find((f) => f.figure === figure);
    return found ? measureBounds(found.min, found.max) : null;
  };
  return { climb: of(FfiFeedFigure.Climb), climbPerKm: of(FfiFeedFigure.ClimbPerKm) };
}
