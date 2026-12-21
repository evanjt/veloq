import type { Insight } from '@/features/insights/types';

export { InsightsPanel } from './components/InsightsPanel';
export { InsightListCard } from './components/InsightListCard';
export { InsightDetailSheet } from './components/InsightDetailSheet';
export { InsightDebugPanel } from './components/InsightDebugPanel';
export { StrengthTab } from './components/StrengthTab';

export { useInsights } from './hooks/useInsights';
export type { DirectionBests } from './lib/directionBests';

export { computeInsightsFromData, fetchInsightsDataFromEngine } from './lib/computeInsightsData';
export { repostActivityNotification } from './lib/regenerateNotification';

export { generateSectionPRInsights } from './generators/sectionPR';
export { generateFitnessMilestoneInsights } from './generators/fitnessMilestone';

export { initialiseInsightsStore } from './store';

export type { Insight, InsightCategory, SectionPR, SeriesPoint, TFunc } from './types';

export { aboutInsights } from './lib/aboutCopy';
export { tapTargetFromPushData } from './lib/pushPayload';
export { buildInsightsParams } from './lib/insightsParams';
export { readTaskRuns, clearTaskRuns, type TaskRunEntry } from './lib/taskRunLog';
export { registerBackgroundNotificationTask } from './backgroundInsightTask';
export { useReopenInsightOnFocus } from './lib/reopenInsight';

/** The sheet routes this feature opens, merged into the shared contract map. */
declare module '@/shared/app/sheetRequest' {
  interface SheetContracts {
    'sheets/insight': { input: Insight; result: never };
  }
}
