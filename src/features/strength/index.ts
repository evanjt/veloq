import type { ExerciseSourceInfoInput } from '@/features/strength/components/ExerciseSourceInfo';
import type { ExercisePickerSheetInput } from '@/features/strength/components/ExercisePicker';
import type {
  RecordedSetSheetInput,
  RecordedSetValues,
} from '@/features/strength/components/RecordedSetSheet';
import type { FfiExercisePickerRow } from 'veloqrs';

export { RecordedSetSheet } from './components/RecordedSetSheet';
export { BodyPairWithLoupe } from './components/BodyPairWithLoupe';
export { ExercisePicker, type ExercisePickerSheetInput } from './components/ExercisePicker';
export { ExerciseTable } from './components/ExerciseTable';
export { ExerciseSourceInfo, type ExerciseSourceInfoInput } from './components/ExerciseSourceInfo';
export { MuscleGroupView } from './components/MuscleGroupView';
export { StrengthActivityCard, type StrengthCardData } from './components/StrengthActivityCard';
export { StrengthCardBodies } from './components/StrengthCardBodies';
export { StrengthBodyDiagram, StrengthBodyDiagramSkeleton } from './components/StrengthBodyDiagram';
export { StrengthProgressionCard } from './components/StrengthProgressionCard';
export { StrengthExerciseList } from './components/StrengthExerciseList';
export { default as ExerciseDetailScreen } from './components/ExerciseDetailScreen';
export { StrengthBalanceView } from './components/StrengthBalanceView';
export { StrengthBalanceScale } from './components/StrengthBalanceScale';
export { StrengthPairsInfoSheet } from './components/StrengthPairsInfoSheet';

export { useExerciseSets, useStrengthCardData } from './hooks/useExerciseSets';
export {
  useOwedStrengthFiles,
  useStrengthScreenData,
  useStrengthTabState,
} from './hooks/useStrengthScreenData';
export { STRENGTH_PERIODS, strengthPeriodOf } from './periods';

export { BODY_INTRINSIC_W } from './lib/bodyScale';
export { type MuscleSlug } from './lib/exerciseMuscleMap';
export { muscleName, balancePairName } from './lib/muscleNames';
export {
  buildStrengthBalancePairs,
  normaliseStrengthProgression,
  normaliseStrengthSummary,
  selectExercises,
  selectProgression,
} from './lib/analysis';

export type { StrengthSummary, StrengthProgressionRecord } from './types';

/** The sheet routes this feature opens, merged into the shared contract map. */
declare module '@/shared/app/sheetRequest' {
  interface SheetContracts {
    'sheets/exercise-picker': { input: ExercisePickerSheetInput; result: FfiExercisePickerRow };
    'sheets/exercise-source-info': { input: ExerciseSourceInfoInput; result: never };
    'sheets/recorded-set': { input: RecordedSetSheetInput; result: RecordedSetValues };
  }
}
