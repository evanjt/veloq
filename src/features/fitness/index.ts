import type { SmoothingSheetInput } from '@/features/fitness/lib/smoothingSheet';
import type { SmoothingWindow } from '@/shared/math/smoothing';
import type {
  PlanDayAnswer,
  PlanDaySheetInput,
  PlanFillSheetInput,
  PlanLineSheetInput,
} from '@/features/fitness/lib/weekPlanSheet';
import type { FfiWeekPlanCommand } from 'veloqrs';

export {
  ClimbingBestRows,
  ClimbingStatusNote,
  FitnessSportRow,
  BestEffortsHeaderButton,
} from './components';

export {
  FitnessChartCard,
  PerformanceCurveSection,
  FitnessTrendSections,
  FitnessThresholdSections,
  FitnessDecouplingSection,
  WellnessTrendsCard,
  WeekPlanCard,
} from './components/sections';

export {
  useFitnessPlace,
  useFitnessRefresh,
  useFitnessScreenData,
  useFitnessWindow,
  useValueWhileActive,
} from './hooks';

export type { FtpSeriesPoint } from './lib/ftpTrendView';

export {
  bestEffortCheckpointLabel,
  BEST_EFFORT_ROW_COUNT,
  bestEffortDisplay,
  bestEffortRows,
  formatEffortValue,
  formZoneColor,
  formZoneBandColor,
  formZoneLabel,
  formZoneBands,
  type FormZone,
} from './lib';

export {
  useSportPreference,
  initialiseSportPreference,
  PRIMARY_SPORT_FAMILY,
  PRIMARY_SPORT_ENGINE_TYPE,
  type PrimarySport,
} from './stores';
export {
  editableFitnessBlocks,
  fitnessBlocksOnPage,
  hiddenFitnessBlocks,
} from './lib/fitnessLayout';
export {
  DEFAULT_LINE_SPORT,
  STRENGTH_SPORT,
  WEEK_PLAN_TEXT_LIMIT,
  fillCommand,
  followShown,
  lineForm,
  lineHasContent,
  nextDayCommand,
  saveCommands,
  savedWeek,
  type LineForm,
  type PlanDayAnswer,
  type PlanDaySheetInput,
} from './lib/weekPlanSheet';
export { lineName, sportName } from './lib/weekPlanView';
export type { SmoothingSheetInput } from './lib/smoothingSheet';
export { FitnessHeaderMenu } from './components/FitnessHeaderMenu';
export { useBestEffortsVisit, useBestEffortsVisits } from './hooks/useBestEffortsVisit';
export { useHasFitnessSource } from './hooks/useHasFitnessSource';
export { useCalendarDayPanel } from './hooks/useCalendarDayPanel';
export type { CalendarPanelCell } from './hooks/useCalendarDayPanel';

/** The sheet routes this feature opens, merged into the shared contract map. */
declare module '@/shared/app/sheetRequest' {
  interface SheetContracts {
    'sheets/smoothing': { input: SmoothingSheetInput; result: SmoothingWindow };
    'sheets/plan-day': { input: PlanDaySheetInput; result: PlanDayAnswer };
    'sheets/plan-line': { input: PlanLineSheetInput; result: FfiWeekPlanCommand[] };
    'sheets/plan-fill': { input: PlanFillSheetInput; result: FfiWeekPlanCommand };
  }
}
