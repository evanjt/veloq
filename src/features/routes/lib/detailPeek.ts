import type { TFunction } from 'i18next';

import { formatDateSpan, formatDistance } from '@/shared/format/format';
import type { HeroStat } from '@/shared/ui/DetailHero';
import { elevationStat, scopeLabels, type HeroScope } from './heroStats';
import type { SectionElevation } from './sectionElevation';
import type { SectionActionChips } from './sectionActionChips';

/** What a route or section card's Peek row says under the name. */
export interface DetailPeekInput {
  /** Whose card it is, which words the count: a route's activities, a section's traversals. */
  kind: 'route' | 'section';
  /** The length of the line drawn: a route's representative, a section's own. */
  distanceMeters: number;
  /** The vertical worth stating, as `sectionElevation` picks it; absent leaves it off. */
  elevation?: SectionElevation | undefined;
  /** What the attempts are narrowed to, with their count, absent until they are read. */
  scope: HeroScope;
  /** The oldest and newest attempt in the range. */
  firstDate: Date | null;
  lastDate: Date | null;
}

/** The separator a Peek line draws between its parts. */
const PEEK_SEPARATOR = ' · ';

/**
 * The keys that word a route's or a section's count, wherever it is drawn: a route's attempts
 * are activities, a section's are traversals. One owner, so a route page never says both.
 */
export function attemptCountKeys(subject: 'route' | 'section') {
  return subject === 'route'
    ? ({ count: 'maps.activitiesCount', summary: 'sections.activitiesSummary' } as const)
    : ({ count: 'sections.traversalsCount', summary: 'sections.traversalsSummary' } as const);
}

/**
 * The line under a card's name: what the attempts are narrowed to, when the sport or the range
 * narrows them, then the span from the first to the last attempt, joined by middle dots. Empty
 * while nothing is known.
 */
export function detailDateLine(input: DetailPeekInput, t: TFunction): string {
  const span = formatDateSpan(input.firstDate, input.lastDate);
  return [...scopeLabels(input.scope, t), ...(span ? [span] : [])].join(PEEK_SEPARATOR);
}

/**
 * The numbers a card's Peek row shows on one line: the distance, the vertical when the input
 * carries one and the attempts the chart plots, left out until they are read. Each direction's
 * best sits on its own line beside its average, never here. Each carries the words a screen
 * reader says for it.
 */
export function detailPeekStats(input: DetailPeekInput, t: TFunction, isMetric = true): HeroStat[] {
  const distance = formatDistance(input.distanceMeters, isMetric);
  const stats: HeroStat[] = [{ text: distance, label: `${t('activity.distance')}: ${distance}` }];
  if (input.elevation) stats.push(elevationStat(input.elevation, t, isMetric));
  if (input.scope.count != null) {
    const visits = t(attemptCountKeys(input.kind).count, { count: input.scope.count });
    stats.push({ text: visits, label: visits });
  }
  return stats;
}

/** One word of a section's kept state, drawn beside the date line. */
interface StatusWord {
  testID: string;
  text: string;
}

/**
 * The kept state a section card states beside its date line, in the order Partly excluded,
 * Pinned, Accepted. Empty when none of them holds.
 */
export function sectionStatusWords(
  chips: SectionActionChips,
  partlyExcluded: boolean,
  t: TFunction
): StatusWord[] {
  const words: StatusWord[] = [];
  if (partlyExcluded) {
    words.push({ testID: 'section-partly-excluded', text: t('sections.partlyExcluded') });
  }
  if (chips.pinned) {
    words.push({ testID: 'section-pinned-version', text: t('sections.pinned') });
  }
  if (chips.accept === 'accepted') {
    words.push({ testID: 'section-accepted', text: t('sections.accepted') });
  }
  return words;
}
