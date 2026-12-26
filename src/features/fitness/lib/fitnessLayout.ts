import type { FfiLayoutBlock, FfiSportHeld } from 'veloqrs';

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
  volume: 'trends',
  trends: 'trends',
  season: 'trends',
} as const satisfies Record<string, FitnessPlace>;

type FitnessBlock = keyof typeof BLOCK_PAGE;

function isFitnessBlock(id: string): id is FitnessBlock {
  return Object.hasOwn(BLOCK_PAGE, id);
}

/**
 * Which cards a library can draw: wellness needs a wellness source, the chart a fitness source,
 * and the zones, curve, thresholds and decoupling cards need the data they read to have been
 * held, over all time, for some sport. A field left out is held.
 */
interface Availability {
  wellness: boolean;
  fitness?: boolean;
  zones?: boolean;
  curve?: boolean;
  thresholds?: boolean;
  decoupling?: boolean;
}

/** The cards the engine's all-time answer says the library can draw, for `Availability`. */
export function heldAvailability(
  held: readonly FfiSportHeld[]
): Required<Pick<Availability, 'zones' | 'curve' | 'thresholds' | 'decoupling'>> {
  return {
    zones: held.some((sport) => sport.heartRate || sport.power),
    curve: held.some((sport) => sport.curve),
    thresholds: held.some((sport) => sport.threshold),
    decoupling: held.some((sport) => sport.decoupling),
  };
}

const ALL_AVAILABLE: Availability = { wellness: true, fitness: true };

function isAvailable(id: string, available: Availability): boolean {
  if (id === 'wellness') return available.wellness;
  if (id === 'chart') return available.fitness ?? true;
  if (id === 'trends') return available.zones ?? true;
  if (id === 'performance') return available.curve ?? true;
  if (id === 'thresholds') return available.thresholds ?? true;
  if (id === 'decoupling') return available.decoupling ?? true;
  return true;
}

/**
 * The cards `place` draws: those of the engine's layout that are shown and belong to the page,
 * in the order the engine returned them. An id the app has no card for is skipped, and the
 * wellness card is left out of a library with no wellness source, the chart card of one with
 * no fitness source, and a data card of a library that has never held its data.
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
