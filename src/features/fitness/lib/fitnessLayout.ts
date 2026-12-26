import type { FfiLayoutBlock } from 'veloqrs';

import type { FitnessPlace } from '@/shared/app/fitnessEntry';

/** The page each card of the engine's fitness registry is drawn on. */
const BLOCK_PAGE = {
  chart: 'fitness',
  wellness: 'fitness',
  plan: 'calendar',
  week: 'calendar',
  calendar: 'calendar',
  performance: 'performance',
  thresholds: 'performance',
  decoupling: 'performance',
  trends: 'trends',
  season: 'trends',
} as const satisfies Record<string, FitnessPlace>;

type FitnessBlock = keyof typeof BLOCK_PAGE;

function isFitnessBlock(id: string): id is FitnessBlock {
  return Object.hasOwn(BLOCK_PAGE, id);
}

/** Which cards a library can draw: wellness needs a wellness source, the chart a fitness source. */
interface Availability {
  wellness: boolean;
  fitness?: boolean;
}

const ALL_AVAILABLE: Availability = { wellness: true, fitness: true };

function isAvailable(id: string, available: Availability): boolean {
  if (id === 'wellness') return available.wellness;
  if (id === 'chart') return available.fitness ?? true;
  return true;
}

/**
 * The cards `place` draws: those of the engine's layout that are shown and belong to the page,
 * in the order the engine returned them. An id the app has no card for is skipped, and the
 * wellness card is left out of a library with no wellness source and the chart card of one with
 * no fitness source.
 */
export function fitnessBlocksOnPage(
  blocks: readonly FfiLayoutBlock[],
  place: FitnessPlace,
  available: Availability = ALL_AVAILABLE
): FitnessBlock[] {
  const onPage: FitnessBlock[] = [];
  for (const block of blocks) {
    if (!isAvailable(block.id, available)) continue;
    if (block.shown && isFitnessBlock(block.id) && BLOCK_PAGE[block.id] === place) {
      onPage.push(block.id);
    }
  }
  return onPage;
}

/**
 * The blocks the layout editor offers: the engine's list, less a card the library cannot draw or
 * the app has no card for yet, which would be a switch for nothing.
 */
export function editableFitnessBlocks(
  blocks: readonly FfiLayoutBlock[],
  available: Availability = ALL_AVAILABLE
): FfiLayoutBlock[] {
  return blocks.filter((block) => isFitnessBlock(block.id) && isAvailable(block.id, available));
}

/** How many cards the layout hides. */
export function hiddenFitnessBlocks(blocks: readonly FfiLayoutBlock[]): number {
  return blocks.filter((block) => !block.shown).length;
}
