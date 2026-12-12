import { navigateTo, type RoutePath } from '@/shared/app/navigation';
import { fromInsightsPath } from '@/shared/app/sectionOrigin';
import { opensTab } from './dataLink';
import { rememberInsightToReopen } from './reopenInsight';

/**
 * Opens a link an insight sheet holds. A stack screen opens over the sheet, which stays
 * presented beneath it, so back returns to the insight. A tab's screen is not pushed over
 * the sheet, so the sheet is left first and its insight is remembered: back from the tab
 * returns to Insights, which reopens that insight.
 */
export function followInsightLink(
  target: RoutePath,
  leaveSheet?: (() => void) | undefined,
  insightId?: string | undefined
): void {
  const path = fromInsightsPath(target);
  if (leaveSheet && opensTab(path)) {
    if (insightId) rememberInsightToReopen(insightId);
    leaveSheet();
  }
  navigateTo(path);
}
