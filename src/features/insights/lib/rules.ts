import type { FfiLayoutBlock, FfiLayoutChoice } from 'veloqrs';

type InsightsEmptyState =
  { kind: 'insights' } | { kind: 'hidden'; count: number } | { kind: 'training' };

/**
 * Whether the athlete has hidden a category: its own switch is off, or it holds sport families
 * and every one is switched off, so none of its rows is kept.
 */
export function categoryHidden(block: FfiLayoutBlock): boolean {
  if (!block.shown) return true;
  return block.sportFamilies.length > 0 && block.sportFamilies.every((family) => !family.on);
}

/** How many insight categories the layout hides. */
export function hiddenInsightBlocks(blocks: readonly FfiLayoutBlock[]): number {
  return blocks.filter(categoryHidden).length;
}

/**
 * What the Insights list says when it has nothing to draw. With categories hidden the list is
 * empty by the athlete's choice, so the state names them instead of promising insights as they
 * train.
 */
export function insightsEmptyState(
  blocks: readonly FfiLayoutBlock[],
  insightCount: number
): InsightsEmptyState {
  if (insightCount > 0) return { kind: 'insights' };
  const count = hiddenInsightBlocks(blocks);
  return count > 0 ? { kind: 'hidden', count } : { kind: 'training' };
}

/** The layout to store when `id` is hidden, every other block keeping its visibility and order. */
export function layoutWithHidden(blocks: readonly FfiLayoutBlock[], id: string): FfiLayoutChoice[] {
  return blocks.map((block) => ({ id: block.id, shown: block.id === id ? false : block.shown }));
}
