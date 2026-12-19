/**
 * Where a status notice comes from: the jobs mark's box on screen, or, on a
 * screen with no mark, the header row, and where the notice sits once it has
 * branched out of either.
 *
 * The mark in the focused screen's title bar measures itself in window
 * coordinates and publishes its box here, and clears it as its screen loses
 * focus. One screen is focused at a time, so one box holds. With no mark in
 * front, the stack publishes the header row instead: a zero-width box on the
 * trailing edge, centred on the native header's bar, so a notice grows from
 * the same corner on every screen and never sits on a title or a row.
 */

import { create } from 'zustand';

import { spacing } from '@/theme';

/** A box in window coordinates, as `measureInWindow` reports it. */
export interface WindowBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface NoticeAnchorState {
  /** The focused mark's box, or null while no mark is in front. */
  box: WindowBox | null;
  /** Which mark published the box, so a screen losing focus clears only its own. */
  owner: string | null;
  /** The header row beneath the top slot, or null before the stack has measured it. */
  header: WindowBox | null;
  publish(owner: string, box: WindowBox): void;
  clear(owner: string): void;
  publishHeader(box: WindowBox | null): void;
}

function sameBox(a: WindowBox | null, b: WindowBox): boolean {
  return a !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function sameOptionalBox(a: WindowBox | null, b: WindowBox | null): boolean {
  return b === null ? a === null : sameBox(a, b);
}

export const useNoticeAnchor = create<NoticeAnchorState>((set) => ({
  box: null,
  owner: null,
  header: null,
  publish: (owner, box) =>
    set((state) => (state.owner === owner && sameBox(state.box, box) ? state : { owner, box })),
  // The next screen's mark may publish before the last one's blur arrives, so a
  // clear from any other owner leaves the box alone.
  clear: (owner) => set((state) => (state.owner === owner ? { owner: null, box: null } : state)),
  publishHeader: (box) =>
    set((state) => (sameOptionalBox(state.header, box) ? state : { header: box })),
}));

/** The box a notice comes from: the focused mark's, else the header row's. */
export function selectNoticeAnchor(state: NoticeAnchorState): WindowBox | null {
  return state.box ?? state.header;
}

/**
 * The header row a screen with no mark draws its notice from. `stackTop` is
 * where the stack's own view starts in the window: beneath a filled top slot
 * that is the slot's bottom, and the stack's own header starts there, with no
 * inset of its own. Beneath an empty slot the header starts at the stack's top
 * and applies the device's top inset itself. The row is centred on the bar, and
 * the box sits at the trailing edge, `spacing.md` in from the window's edge:
 * the right edge, or the left under right-to-left.
 */
export function headerRowAnchor(input: {
  barWidth: number;
  rtl: boolean;
  hasTopBanner: boolean;
  stackTop: number;
  deviceTop: number;
  headerHeight: number;
}): WindowBox {
  const headerTop = input.stackTop + (input.hasTopBanner ? 0 : input.deviceTop);
  return {
    x: input.rtl ? spacing.md : input.barWidth - spacing.md,
    y: headerTop + input.headerHeight / 2,
    width: 0,
    height: 0,
  };
}

/** The widest a notice draws: half the bar, so it stays clear of a leading title. */
export function noticeCap(barWidth: number): number {
  return barWidth / 2;
}

/** Whether a notice from this anchor grows toward the left: it always grows toward the centre. */
export function noticeGrowsLeft(anchor: WindowBox, barWidth: number): boolean {
  return anchor.x + anchor.width / 2 > barWidth / 2;
}

/**
 * The box an open notice takes: in the mark's row, centred on it, its near edge
 * `spacing.xs` from the mark and growing toward the centre of the bar, no wider
 * than the cap. The anchor comes from the window, so it is physical: under
 * right-to-left the mark sits at the left and the notice grows rightward.
 */
export function placeNotice(
  anchor: WindowBox,
  barWidth: number,
  notice: { width: number; height: number }
): WindowBox {
  const width = Math.min(notice.width, noticeCap(barWidth));
  const x = noticeGrowsLeft(anchor, barWidth)
    ? anchor.x - spacing.xs - width
    : anchor.x + anchor.width + spacing.xs;
  return {
    x: Math.min(Math.max(x, 0), barWidth - width),
    y: anchor.y + (anchor.height - notice.height) / 2,
    width,
    height: notice.height,
  };
}

/**
 * The style that pins a placed notice by its edge nearest the mark, so the
 * notice grows away from the mark as its words lay out. Under right-to-left
 * React Native swaps `left` for `right` when `flipsLeft` holds, so the key is
 * swapped back to reach the same physical edge.
 */
export function noticeEdgeStyle(
  box: WindowBox,
  barWidth: number,
  growsLeft: boolean,
  flipsLeft: boolean
): { left: number } | { right: number } {
  if (growsLeft) {
    const fromRight = barWidth - (box.x + box.width);
    return flipsLeft ? { left: fromRight } : { right: fromRight };
  }
  return flipsLeft ? { right: box.x } : { left: box.x };
}

/**
 * The slot the jobs bar is laid out in: the mark's row, the bar's near edge
 * pinned at the mark's own edge (held inside the safe area), and a width cap
 * that ends at the far safe-area edge, so a long line is clipped there rather
 * than running off the screen. Under right-to-left React Native swaps `left`
 * for `right` when `flipsLeft` holds, so the key is swapped back.
 */
export function jobsBarSlot(
  anchor: WindowBox,
  barWidth: number,
  insets: { left: number; right: number },
  flipsLeft: boolean
): { top: number; height: number; maxWidth: number } & ({ left: number } | { right: number }) {
  const row = { top: anchor.y, height: anchor.height };
  if (noticeGrowsLeft(anchor, barWidth)) {
    const fromRight = Math.max(barWidth - (anchor.x + anchor.width), insets.right);
    const maxWidth = Math.max(barWidth - fromRight - insets.left, 0);
    return { ...row, maxWidth, ...(flipsLeft ? { left: fromRight } : { right: fromRight }) };
  }
  const fromLeft = Math.max(anchor.x, insets.left);
  const maxWidth = Math.max(barWidth - fromLeft - insets.right, 0);
  return { ...row, maxWidth, ...(flipsLeft ? { right: fromLeft } : { left: fromLeft }) };
}

/** `inner`'s box with `outer`'s top left corner as its origin. */
export function boxWithin(inner: WindowBox, outer: WindowBox): WindowBox {
  return { ...inner, x: inner.x - outer.x, y: inner.y - outer.y };
}
