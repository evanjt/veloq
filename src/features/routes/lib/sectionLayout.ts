import type { FfiLayoutBlock } from 'veloqrs';

/** The block the section card's chart is, which the athlete can move but never hide. */
const SECTION_PERFORMANCE_BLOCK = 'performance';

/** The rows that open a section's pages and sheets, by the block each is. */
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

/** How many blocks the layout hides. */
export function hiddenCount(blocks: readonly FfiLayoutBlock[]): number {
  return blocks.filter((block) => !block.shown).length;
}

/** The i18n key a block is named by, one per block the section registry has. */
export const BLOCK_LABEL_KEYS = {
  performance: 'sections.performanceOverTime',
  calendar: 'sections.calendarLink',
  laps: 'sections.laps',
  history: 'sectionHistory.title',
  export: 'export.title',
} as const;
