/** Where a chart's visible Show data link is drawn. */
type ShowDataPlacement = 'header' | 'inline' | 'none';

/**
 * A chart in a card whose header accessory is free offers Show data there, so the plot has no
 * row under it. Where the accessory is taken, or the chart is in no card, the link stays under
 * the plot. A chart with no rows to list, or with its visible link turned off, draws none; the
 * plot's accessibility action does not depend on this.
 */
export function showDataPlacement({
  inCard,
  accessoryTaken,
  visible,
}: {
  inCard: boolean;
  accessoryTaken: boolean;
  visible: boolean;
}): ShowDataPlacement {
  if (!visible) return 'none';
  return inCard && !accessoryTaken ? 'header' : 'inline';
}
