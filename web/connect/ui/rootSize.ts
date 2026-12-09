// Lengths the page sets from script follow the reader's text size. A width kept in storage is in
// pixels at the default root size, so what is already kept stays valid, and it is drawn as rem: the
// browser scales it with the root. A pixel the pointer or the layout reports is on screen, so it
// is read back into the kept unit at the root size now in force.

export const DEFAULT_ROOT_PX = 16;

/** The root element's font size in pixels; the default where there is no document or no length. */
export function rootFontPx(): number {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function')
    return DEFAULT_ROOT_PX;
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(size) && size > 0 ? size : DEFAULT_ROOT_PX;
}

const usable = (rootPx: number) =>
  Number.isFinite(rootPx) && rootPx > 0 ? rootPx : DEFAULT_ROOT_PX;

/** A kept width as the rem length the stylesheet engine scales. */
export const remLength = (kept: number): string => `${kept / DEFAULT_ROOT_PX}rem`;

/** A width in screen pixels as the kept unit, at the given root size. */
export const fromScreenPx = (px: number, rootPx: number = rootFontPx()): number =>
  (px * DEFAULT_ROOT_PX) / usable(rootPx);

/** A kept width as screen pixels, at the given root size. */
export const toScreenPx = (kept: number, rootPx: number = rootFontPx()): number =>
  (kept * usable(rootPx)) / DEFAULT_ROOT_PX;
