import type { FfiLayoutBlock } from 'veloqrs';

import { linkRowsAround, type LinkBlock } from './sectionLayout';

/** The name the engine's layout registry knows the route detail by. */
export const ROUTE_LAYOUT_SCREEN = 'route';

/** The hero parts of the route registry, which the athlete can hide. */
type RouteHeroBlock = 'stats' | 'directions';

/** The rows that open a route's pages and sheets. */
type RouteLinkBlock = Extract<LinkBlock, 'calendar' | 'history' | 'export'>;

const ROUTE_LINKS: readonly RouteLinkBlock[] = ['calendar', 'history', 'export'];

/** Whether a hero part draws. Without a read there is no layout to apply, so every part draws. */
export function routeHeroShown(blocks: readonly FfiLayoutBlock[], part: RouteHeroBlock): boolean {
  if (blocks.length === 0) return true;
  return blocks.find((block) => block.id === part)?.shown ?? true;
}

/**
 * Where the route's link rows sit against the chart: the rows ranked before it and the rows after
 * it, each in layout order. Without a read every row follows the chart in the default order.
 */
export function routeLinkRows(blocks: readonly FfiLayoutBlock[]): {
  above: RouteLinkBlock[];
  below: RouteLinkBlock[];
} {
  if (blocks.length === 0) return { above: [], below: [...ROUTE_LINKS] };
  const around = linkRowsAround(blocks);
  const only = (rows: LinkBlock[]) =>
    rows.filter((row): row is RouteLinkBlock => (ROUTE_LINKS as readonly string[]).includes(row));
  return { above: only(around.above), below: only(around.below) };
}

/** How many blocks the layout hides, for the row that opens the editor. */
export function routeHiddenCount(blocks: readonly FfiLayoutBlock[]): number {
  return blocks.filter((block) => !block.shown).length;
}
