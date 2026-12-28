import type { SmoothingSheetInput } from '@/features/fitness/lib/smoothingSheet';
import type { SmoothingWindow } from '@/shared/math/smoothing';
import type {
  PlanActivitySheetInput,
  PlanDayAnswer,
  PlanDaySheetInput,
  PlanFillSheetInput,
  PlanMoveSheetInput,
  PlanLineSheetInput,
  PlanPlacesAnswer,
  PlanPlacesSheetInput,
  PlanStepsSheetInput,
} from '@/features/fitness/lib/weekPlanSheet';
import type { FfiPairCandidate, FfiWeekPlanCommand } from 'veloqrs';
import type { BuilderItem } from '@/features/fitness/lib/stepsBuilder';
import type {
  PlanForActivityChoice,
  PlanForActivitySheetInput,
} from '@/features/fitness/lib/activityPlan';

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
  PRIMARY_SPORT_OF_FAMILY,
  PRIMARY_SPORT_ENGINE_TYPE,
  type PrimarySport,
} from './stores';
export {
  editableFitnessBlocks,
  fitnessBlocksOnPage,
  heldAvailability,
  hiddenFitnessBlocks,
} from './lib/fitnessLayout';
export {
  DEFAULT_LINE_SPORT,
  STRENGTH_SPORT,
  WEEK_PLAN_TEXT_LIMIT,
  canStartEntry,
  copyToCommand,
  copyWeeksCommand,
  fillCommand,
  activityCommands,
  answerable,
  canChooseActivity,
  followShown,
  formChanged,
  hasMoreFields,
  lineCanSave,
  lineForm,
  lineHasContent,
  raceNeedsDay,
  moveToCommand,
  moveSeriesCommand,
  moveWeeksCommand,
  MAX_REPEAT_WEEKS,
  NO_REPEAT,
  removeCommand,
  seriesReach,
  seriesReachOrUnknown,
  reachOffersLater,
  repeatCommand,
  stepsCommandFor,
  addStepsCommand,
  nextWeekCommand,
  weeksBetween,
  nextEntryForm,
  nextDayCommand,
  saveCommands,
  savedWeek,
  startsAtValid,
  stepsSeconds,
  type LineForm,
  type RepeatForm,
  type SeriesScope,
  type ActivityAction,
  type PlanActivitySheetInput,
  type PlanPlacesAnswer,
  type PlanPlacesSheetInput,
  type PlanDayAnswer,
  type PlanDaySheetInput,
} from './lib/weekPlanSheet';
export {
  MAX_REPEAT_COUNT,
  STEP_KINDS,
  STEP_WORDS_LIMIT,
  barSteps,
  canSaveSteps,
  itemsFromBody,
  itemsFromReadSteps,
  newRepeat,
  newStep,
  overBudget,
  stepsBody,
  totalSeconds,
  type BuilderItem,
  type BuilderStep,
  type StepKind,
  type TargetMetric,
  TARGET_METRICS,
  TARGET_DEFAULT,
  TARGET_MIN,
  TARGET_MAX,
  CADENCE_DEFAULT,
  CADENCE_MIN,
  CADENCE_MAX,
} from './lib/stepsBuilder';
export {
  activityPlanCommands,
  entriesForActivity,
  newEntryDraft,
  type ActivityPlanSubject,
  type PlanForActivityChoice,
  type PlanForActivitySheetInput,
} from './lib/activityPlan';
export {
  addStartDay,
  lineName,
  raceLabel,
  shiftWeek,
  sportName,
  weekOf,
  weekRange,
} from './lib/weekPlanView';
export { useWeekPlanActions, useWeekPlanVersion } from './hooks/useWeekPlanActions';
export { PlanRow } from './components/sections/PlanRow';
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
    'sheets/plan-activity': { input: PlanActivitySheetInput; result: FfiPairCandidate };
    'sheets/plan-places': { input: PlanPlacesSheetInput; result: PlanPlacesAnswer };
    'sheets/plan-for-activity': { input: PlanForActivitySheetInput; result: PlanForActivityChoice };
    'sheets/plan-line': { input: PlanLineSheetInput; result: FfiWeekPlanCommand[] };
    'sheets/plan-fill': { input: PlanFillSheetInput; result: FfiWeekPlanCommand };
    'sheets/plan-move': { input: PlanMoveSheetInput; result: FfiWeekPlanCommand };
    'sheets/plan-steps': { input: PlanStepsSheetInput; result: { items: BuilderItem[] } };
  }
}
