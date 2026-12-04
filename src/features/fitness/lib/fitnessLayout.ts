import type { FfiLayoutBlock } from 'veloqrs';

import type { FitnessPlace } from '@/shared/app/fitnessEntry';

/** The page each card of the engine's fitness registry is drawn on. */
const BLOCK_PAGE = {
  chart: 'fitness',
  wellness: 'fitness',
  definitions: 'fitness',
  week: 'calendar',
  calendar: 'calendar',
  season: 'calendar',
  performance: 'performance',
  trends: 'trends',
} as const satisfies Record<string, FitnessPlace>;

export type FitnessBlock = keyof typeof BLOCK_PAGE;

/** The i18n key each card is named by in the layout editor, one per block the registry has. */
export const FITNESS_BLOCK_LABEL_KEYS = {
  chart: 'fitnessScreen.fitnessAndFatigue',
  wellness: 'wellnessScreen.trends',
  definitions: 'fitnessScreen.understandingMetrics',
  week: 'stats.thisWeek',
  calendar: 'stats.activityCalendar',
  season: 'stats.seasonComparison',
  performance: 'fitnessScreen.places.performance',
  trends: 'fitnessScreen.places.trends',
} as const satisfies Record<FitnessBlock, string>;

function isFitnessBlock(id: string): id is FitnessBlock {
  return Object.hasOwn(BLOCK_PAGE, id);
}

/**
 * The cards `place` draws: those of the engine's layout that are shown and belong to the page,
 * in the order the engine returned them. An id the app has no card for is skipped.
 */
export function fitnessBlocksOnPage(
  blocks: readonly FfiLayoutBlock[],
  place: FitnessPlace
): FitnessBlock[] {
  const onPage: FitnessBlock[] = [];
  for (const block of blocks) {
    if (block.shown && isFitnessBlock(block.id) && BLOCK_PAGE[block.id] === place) {
      onPage.push(block.id);
    }
  }
  return onPage;
}

/** How many cards the layout hides. */
export function hiddenFitnessBlocks(blocks: readonly FfiLayoutBlock[]): number {
  return blocks.filter((block) => !block.shown).length;
}
