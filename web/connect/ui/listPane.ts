// The list pane of the map pages: Map, Routes and Sections share one width. It is measured in rem,
// so it scales with the root font size, the same as the name column it holds.

/** The default, minimum and maximum width of the list pane, in rem. */
export const LIST_PANE_REM = { width: 28.5, min: 17.5, max: 35 } as const;

const FALLBACK_ROOT_PX = 16;

/** The root font size in pixels, which a rem measure is scaled by. */
function rootPixels(): number {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return FALLBACK_ROOT_PX;
  }
  const size = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(size) && size > 0 ? size : FALLBACK_ROOT_PX;
}

/** The list pane's default, minimum and maximum width in pixels, at the current root font size. */
export function listPaneWidths(): { defaultWidth: number; minWidth: number; maxWidth: number } {
  const rem = rootPixels();
  return {
    defaultWidth: LIST_PANE_REM.width * rem,
    minWidth: LIST_PANE_REM.min * rem,
    maxWidth: LIST_PANE_REM.max * rem,
  };
}
