import type { FfiLayoutBlock } from 'veloqrs';

/** The block the section card's chart is, which the athlete can move but never hide. */
const SECTION_PERFORMANCE_BLOCK = 'performance';

/** The rows that open a detail card's pages and sheets below its chart, by the block each is. */
export const LINK_BLOCKS = ['calendar', 'laps', 'history', 'export'] as const;
export type LinkBlock = (typeof LINK_BLOCKS)[number];

function isLink(id: string): id is LinkBlock {
  return (LINK_BLOCKS as readonly string[]).includes(id);
}

/**
 * Where the shown link rows sit against the chart in the layout the engine returned: the rows
 * ranked before it, then the rows ranked after it, each in layout order.
 */
export function linkRowsAround(blocks: readonly FfiLayoutBlock[]): {
  above: LinkBlock[];
  below: LinkBlock[];
} {
  const above: LinkBlock[] = [];
  const below: LinkBlock[] = [];
  let past = false;
  for (const block of blocks) {
    if (block.id === SECTION_PERFORMANCE_BLOCK) past = true;
    else if (block.shown && isLink(block.id)) (past ? below : above).push(block.id);
  }
  return { above, below };
}

/** The block that lists the shown direction's best efforts under the chart. */
const SECTION_EFFORTS_BLOCK = 'efforts';

/** The block of the aerobic efficiency card, which the experimental switch shows. */
const SECTION_EFFICIENCY_BLOCK = 'efficiency';

/**
 * Which side of the chart the layout puts `id` on, or null when it hides the block or the layout
 * has none.
 */
export function blockSide(blocks: readonly FfiLayoutBlock[], id: string): 'above' | 'below' | null {
  let past = false;
  for (const block of blocks) {
    if (block.id === SECTION_PERFORMANCE_BLOCK) past = true;
    else if (block.id === id) return block.shown ? (past ? 'below' : 'above') : null;
  }
  return null;
}

/** Which side of the chart the layout puts the best efforts on, or null when it hides them. */
export function effortsSide(blocks: readonly FfiLayoutBlock[]): 'above' | 'below' | null {
  return blockSide(blocks, SECTION_EFFORTS_BLOCK);
}

/**
 * The section's blocks the athlete is offered: the efficiency card's block only while its
 * experimental switch is on, so the layout neither draws nor lists a card that is switched off.
 */
export function visibleSectionBlocks(
  blocks: readonly FfiLayoutBlock[],
  efficiencyOn: boolean
): FfiLayoutBlock[] {
  return efficiencyOn
    ? [...blocks]
    : blocks.filter((block) => block.id !== SECTION_EFFICIENCY_BLOCK);
}

/** How many blocks the layout hides. */
export function hiddenCount(blocks: readonly FfiLayoutBlock[]): number {
  return blocks.filter((block) => !block.shown).length;
}
