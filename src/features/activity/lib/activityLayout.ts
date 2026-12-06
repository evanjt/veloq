import type { FfiLayoutBlock, FfiLayoutChoice } from 'veloqrs';

import type { ChartTypeId } from './chartConfig';

/** The name the engine's layout registry knows the activity detail by. */
export const ACTIVITY_LAYOUT_SCREEN = 'activity';

/** The cards of the engine's activity registry that are not lanes. */
type ActivityCard = 'chart' | 'zones' | 'stats';

const LANE_PREFIX = 'lane_';

/** The registry id of the lane that draws `chart`. */
export function laneBlockId(chart: ChartTypeId): string {
  return `${LANE_PREFIX}${chart}`;
}

function laneOf(block: FfiLayoutBlock, known: ReadonlySet<string>): ChartTypeId | undefined {
  if (!block.id.startsWith(LANE_PREFIX)) return undefined;
  const chart = block.id.slice(LANE_PREFIX.length);
  return known.has(chart) ? (chart as ChartTypeId) : undefined;
}

/**
 * The name each chart lane is given in the layout editor, by its lane block id. The names are the
 * chart configs' own, so the editor and the chart read the same label.
 */
export function activityLaneLabels(
  configs: Readonly<Record<string, { readonly label: string }>>
): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const [chart, config] of Object.entries(configs)) {
    labels[laneBlockId(chart as ChartTypeId)] = config.label;
  }
  return labels;
}

/**
 * Whether a card draws. Without a read there is no layout to apply, so every card draws.
 */
export function activityCardShown(blocks: readonly FfiLayoutBlock[], card: ActivityCard): boolean {
  if (blocks.length === 0) return true;
  return blocks.find((block) => block.id === card)?.shown ?? true;
}

/**
 * The lanes the athlete chose, in the order the layout stacks them. Empty when none is chosen,
 * which draws the sport's own default lane.
 */
export function chosenLanes(
  blocks: readonly FfiLayoutBlock[],
  known: ReadonlySet<string>
): ChartTypeId[] {
  const lanes: ChartTypeId[] = [];
  for (const block of blocks) {
    const lane = laneOf(block, known);
    if (lane && block.shown) lanes.push(lane);
  }
  return lanes;
}

/**
 * The layout to store when `selected` is the set of lanes the chart draws. Every other card keeps
 * its place and its flag. A lane the athlete chose that this activity has no stream for keeps its
 * flag, so a visit to a ride without power does not forget the power lane chosen on another.
 */
export function layoutWithLanes(
  blocks: readonly FfiLayoutBlock[],
  selected: readonly ChartTypeId[],
  available: ReadonlySet<string>,
  known: ReadonlySet<string>
): FfiLayoutChoice[] {
  const drawn = new Set<string>(selected);
  return blocks.map((block) => {
    const lane = laneOf(block, known);
    if (!lane) return { id: block.id, shown: block.shown };
    return { id: block.id, shown: available.has(lane) ? drawn.has(lane) : block.shown };
  });
}

/** `selected` in the order the layout stacks the lanes, a lane the layout lacks last. */
export function inLaneOrder(
  blocks: readonly FfiLayoutBlock[],
  selected: readonly ChartTypeId[],
  known: ReadonlySet<string>
): ChartTypeId[] {
  const rank = (lane: ChartTypeId) => {
    const at = blocks.findIndex((block) => laneOf(block, known) === lane);
    return at < 0 ? Number.MAX_SAFE_INTEGER : at;
  };
  return [...selected].sort((a, b) => rank(a) - rank(b));
}

/** How many cards and lanes the layout hides, for the footer that opens the editor. */
export function hiddenCards(blocks: readonly FfiLayoutBlock[]): number {
  return blocks.filter((block) => !block.shown && !block.id.startsWith(LANE_PREFIX)).length;
}
