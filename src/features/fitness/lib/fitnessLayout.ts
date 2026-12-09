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

type FitnessBlock = keyof typeof BLOCK_PAGE;

function isFitnessBlock(id: string): id is FitnessBlock {
  return Object.hasOwn(BLOCK_PAGE, id);
}

/**
 * The cards `place` draws: those of the engine's layout that are shown and belong to the page,
 * in the order the engine returned them. An id the app has no card for is skipped, and the
 * wellness card is left out of a library with no wellness source.
 */
export function fitnessBlocksOnPage(
  blocks: readonly FfiLayoutBlock[],
  place: FitnessPlace,
  available: { wellness: boolean } = { wellness: true }
): FitnessBlock[] {
  const onPage: FitnessBlock[] = [];
  for (const block of blocks) {
    if (!available.wellness && block.id === 'wellness') continue;
    if (block.shown && isFitnessBlock(block.id) && BLOCK_PAGE[block.id] === place) {
      onPage.push(block.id);
    }
  }
  return onPage;
}

/** How many cards the layout hides. */
/**
 * The blocks the layout editor offers: the engine's list, less the wellness card in a library
 * with no wellness source, which would be a switch for a card that cannot draw.
 */
export function editableFitnessBlocks(
  blocks: readonly FfiLayoutBlock[],
  available: { wellness: boolean } = { wellness: true }
): FfiLayoutBlock[] {
  return blocks.filter((block) => available.wellness || block.id !== 'wellness');
}

export function hiddenFitnessBlocks(blocks: readonly FfiLayoutBlock[]): number {
  return blocks.filter((block) => !block.shown).length;
}
