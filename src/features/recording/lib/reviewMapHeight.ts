/** The review map's share of the window height. */
const MAP_FRACTION = 0.45;

/** A header band tall enough to sit behind the transparent header, below the status bar inset. */
export const COLLAPSED_MAP_HEIGHT = 56;

/**
 * The review map hero's height below the status bar inset. It collapses while the keyboard is up,
 * because the hero sits above the form and keeps its height otherwise, leaving the form and the
 * footer the few points that remain.
 */
export function reviewMapHeight({
  windowHeight,
  hasGps,
  keyboardUp,
}: {
  windowHeight: number;
  hasGps: boolean;
  keyboardUp: boolean;
}): number {
  if (!hasGps) return 0;
  return keyboardUp ? COLLAPSED_MAP_HEIGHT : windowHeight * MAP_FRACTION;
}
