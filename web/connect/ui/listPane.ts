// The list pane of the map pages: Map, Routes and Sections share one width. It is measured in rem,
// so it scales with the root font size, the same as the name column it holds.

/** The default, minimum and maximum width of the list pane, in rem. */
export const LIST_PANE_REM = { width: 28.5, min: 17.5, max: 35 } as const;

/** The list pane's width props for a `SplitPane`. */
export const LIST_PANE_PROPS = {
  defaultRem: LIST_PANE_REM.width,
  minRem: LIST_PANE_REM.min,
  maxRem: LIST_PANE_REM.max,
} as const;
