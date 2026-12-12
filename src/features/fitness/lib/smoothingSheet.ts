import type { TimeRange } from '@/shared/app/timeRange';
import type { SmoothingWindow } from '@/shared/math/smoothing';

/** The input to the wellness smoothing picker, a sheet opened with `openSheet` and answered with the chosen window. */
export interface SmoothingSheetInput {
  window: SmoothingWindow;
  /** The range the caller draws, which Auto resolves against. */
  timeRange: TimeRange;
}
