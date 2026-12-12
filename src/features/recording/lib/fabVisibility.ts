/**
 * Whether the record button is on screen over a scrolling list.
 *
 * `anchor` is the scroll offset of the furthest point the list reached in the
 * direction it last moved: the lowest offset while the button shows, the
 * highest while it is hidden. A change of state needs the list to move back
 * from that point by more than `SCROLL_SLOP`, so a slow scroll that moves in
 * small steps still hides once its total passes the slop, and a jitter of a
 * few dp keeps the state it had.
 */
export interface FabVisibility {
  shown: boolean;
  anchor: number;
}

export const FAB_VISIBILITY_START: FabVisibility = { shown: true, anchor: 0 };

/** Movement, in dp, past which a change of direction changes the state. */
const SCROLL_SLOP = 8;

/**
 * The next visibility for a scroll offset.
 *
 * `scrollRange` is how far the list can scroll: its content height less the
 * viewport. The button always shows at the top and at the end of the list, and
 * always while a screen reader is on.
 */
export function fabVisibility(
  previous: FabVisibility,
  offset: number,
  scrollRange: number,
  screenReader: boolean
): FabVisibility {
  if (screenReader || offset <= 0 || offset >= scrollRange) {
    return { shown: true, anchor: offset };
  }
  if (previous.shown) {
    if (offset - previous.anchor > SCROLL_SLOP) return { shown: false, anchor: offset };
    return { shown: true, anchor: Math.min(previous.anchor, offset) };
  }
  if (previous.anchor - offset > SCROLL_SLOP) return { shown: true, anchor: offset };
  return { shown: false, anchor: Math.max(previous.anchor, offset) };
}
