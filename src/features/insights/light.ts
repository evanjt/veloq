/**
 * What a module that must not load the Insights components needs: the types, the
 * widget's pick from the ranked list, and the ranking itself, which a headless
 * widget refresh runs. `scripts/lint-feature-imports.mjs` counts an import of it
 * as a barrel import.
 */
export { widgetInsights } from './lib/widgetInsights';
export { computeInsightsFromData, fetchInsightsDataFromEngine } from './lib/computeInsightsData';
export type { Insight, InsightCategory, TFunc } from './types';
export {
  LINK_WAKE_EVENT,
  linkWakeOf,
  openTappedPush,
  pushDataAthleteId,
  pushDataLibraryId,
  tapTargetFromPushData,
} from './lib/pushPayload';
export type { LinkWake } from './lib/pushPayload';
export { INSIGHTS_CONFIG, confidenceFrom } from './lib/config';
export { HISTORY_MIN_POINTS } from './lib/sparkline';
export { printedValue } from './lib/printedValue';
export type { HistorySeries, InsightHistory } from './types';
export { useReopenInsightOnFocus } from './lib/reopenInsight';
