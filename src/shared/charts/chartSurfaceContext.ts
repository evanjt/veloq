import { createContext, useContext } from 'react';

import type { AccessibleAction } from '@/shared/ui/accessibleActions';

/**
 * What a chart surface hands the plot inside it. iOS does not expose what sits inside an
 * accessibility element, so a surface that is one image hides an adjustable plot from VoiceOver.
 * An adjustable plot claims the surface instead: the surface stops being an element, and the plot
 * speaks the summary and offers Show data itself.
 */
export interface ChartSurfaceReading {
  /** The sentence the surface would speak for the plot, empty until a screen reader needs it. */
  summary: string;
  /** Show data as an action, null when the plot has no rows. */
  showData: AccessibleAction | null;
  /** Called while a plot is adjustable; the returned function releases the claim. */
  claim: () => () => void;
}

export const ChartSurfaceContext = createContext<ChartSurfaceReading | null>(null);

/** The surrounding surface, null for a plot that sits outside one. */
export function useChartSurface(): ChartSurfaceReading | null {
  return useContext(ChartSurfaceContext);
}
