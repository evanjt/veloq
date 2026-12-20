import { useCallback, useEffect, useMemo, useRef } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { routeFromData } from './entryRoutes';

import type { ActivityEditSheetInput } from '@/features/activity/lib/activityEdit';
import type { ActivityLabelsSheetInput } from '@/features/activity/lib/activityLabels';
import type { StatDetail } from '@/features/activity/components/stats/types';
import type { Insight } from '@/features/insights/types';
import type { ExerciseSourceInfoInput } from '@/features/strength/components/ExerciseSourceInfo';
import type { ExercisePickerSheetInput } from '@/features/strength/components/ExercisePicker';
import type { DataFieldType } from '@/features/recording/types';
import type {
  MergeConfirmSheetInput,
  MergeConfirmSheetResult,
} from '@/features/routes/lib/mergeSheets';
import type { ParamEditorSheetInput } from '@/features/routes/lib/paramEditorSheet';
import type { RenameSheetInput } from '@/features/routes/lib/renameSheet';
import type { PairingAnswer, PairingAsk } from '@/features/settings/components/PairingAskSheet';
import type { ExportForm } from '@/features/settings/lib/backup/backup';
import type { RecoveryKeySheetInput } from '@/features/settings/lib/backup/recoveryKeySheet';
import type { ThresholdEditorInput } from '@/features/settings/lib/thresholdEditor';
import type { DayActivitiesInput } from '@/features/activity/lib/dayActivitiesSheet';
import type {
  ActivityTypeSheetInput,
  FieldPickerSheetInput,
  RouteOverlaySheetInput,
  StrengthSetSheetInput,
} from '@/features/recording/lib/recordingSheetInputs';
import type { SectionChooserInput } from '@/features/maps/lib/sectionChooserSheet';
import type { SmoothingSheetInput } from '@/features/fitness/lib/smoothingSheet';
import type { TileCacheBudgetSheetInput } from '@/features/settings/lib/tileCacheBudgetSheet';
import type { UnderPointInput } from '@/features/maps/lib/underPointSheet';
import type { ChartTable } from '@/shared/charts/chartSummary';
import type { SmoothingWindow } from '@/shared/math/smoothing';
import type { ActivityType } from '@/shared/native/sportTaxonomy.generated';
import type { FfiExercisePickerRow } from 'veloqrs';

import type { ExplainerInput, ExportSheetInput, LayoutSheetInput } from './sheetInputs';
import { goBack } from './navigation';

/** The picked strength file the import sheet reads. */
export interface StrengthImportSheetInput {
  fileName: string;
  data: ArrayBuffer;
}

export type SheetResult<R> = { kind: 'selected'; value: R } | { kind: 'cancelled' };

/**
 * Every sheet route that is opened with a request: its input, and the value it answers with.
 * `never` is a sheet that only displays. A route absent here cannot be opened through `openSheet`.
 */
export interface SheetContracts {
  'sheets/activity-edit': { input: ActivityEditSheetInput; result: true };
  'sheets/activity-labels': { input: ActivityLabelsSheetInput; result: true };
  'sheets/activity-type': { input: ActivityTypeSheetInput; result: ActivityType };
  'sheets/chart-data': { input: ChartTable; result: never };
  'sheets/crash-log': { input: null; result: never };
  'sheets/day-activities': { input: DayActivitiesInput; result: string };
  'sheets/edit-layout': { input: LayoutSheetInput; result: true };
  'sheets/exercise-picker': { input: ExercisePickerSheetInput; result: FfiExercisePickerRow };
  'sheets/exercise-source-info': { input: ExerciseSourceInfoInput; result: never };
  'sheets/explainer': { input: ExplainerInput; result: never };
  'sheets/export': { input: ExportSheetInput; result: never };
  'sheets/export-form': { input: null; result: ExportForm };
  'sheets/field-picker': { input: FieldPickerSheetInput; result: DataFieldType };
  'sheets/history-range': { input: Record<string, never>; result: never };
  'sheets/home-privacy': { input: null; result: never };
  'sheets/insight': { input: Insight; result: never };
  'sheets/insight-debug': { input: undefined; result: never };
  'sheets/intervals-adds': { input: null; result: never };
  'sheets/merge-confirm': { input: MergeConfirmSheetInput; result: MergeConfirmSheetResult };
  'sheets/pairing-ask': { input: PairingAsk; result: PairingAnswer };
  'sheets/param-editor': { input: ParamEditorSheetInput; result: number };
  'sheets/recovery-key': { input: RecoveryKeySheetInput; result: void };
  'sheets/remote-link': { input: Record<string, never>; result: never };
  'sheets/rename': { input: RenameSheetInput; result: void };
  'sheets/route-overlay': { input: RouteOverlaySheetInput; result: string | null };
  'sheets/section-chooser': { input: SectionChooserInput; result: string };
  'sheets/strength-set': { input: StrengthSetSheetInput; result: true | number };
  'sheets/strength-import': { input: StrengthImportSheetInput; result: true };
  'sheets/smoothing': { input: SmoothingSheetInput; result: SmoothingWindow };
  'sheets/stat-detail': { input: StatDetail; result: never };
  'sheets/threshold-editor': { input: ThresholdEditorInput; result: void };
  'sheets/tile-cache-budget': { input: TileCacheBudgetSheetInput; result: number };
  'sheets/under-point': { input: UnderPointInput; result: string };
  'sheets/webdav': { input: null; result: void };
}

export type SheetRoute = keyof SheetContracts;
type SheetInput<K extends SheetRoute> = SheetContracts[K]['input'];
type SheetAnswer<K extends SheetRoute> = SheetContracts[K]['result'];

interface Pending {
  input: unknown;
  settle: (result: SheetResult<unknown>) => void;
}

// Input and result stay in memory: a route param is a string, and an object input needs no encoding.
const pending = new Map<string, Pending>();
let counter = 0;

function settle(id: string, result: SheetResult<unknown>): boolean {
  const entry = pending.get(id);
  if (!entry) return false;
  pending.delete(id);
  entry.settle(result);
  return true;
}

export function openSheet<K extends SheetRoute>(
  route: K,
  input: SheetInput<K>
): Promise<SheetResult<SheetAnswer<K>>> {
  return openSheetWithId(route, input).result;
}

function openSheetWithId<K extends SheetRoute>(
  route: K,
  input: SheetInput<K>
): { id: string; result: Promise<SheetResult<SheetAnswer<K>>> } {
  counter += 1;
  const id = `sheet-${counter}`;
  const result = new Promise<SheetResult<SheetAnswer<K>>>((resolve) => {
    pending.set(id, { input, settle: resolve as Pending['settle'] });
  });
  router.push(routeFromData({ pathname: route, params: { request: id } }));
  return { id, result };
}

/** A caller's opener. Every sheet it opened and left unanswered is cancelled when the caller unmounts. */
export function useSheetOpener(): <K extends SheetRoute>(
  route: K,
  input: SheetInput<K>
) => Promise<SheetResult<SheetAnswer<K>>> {
  const opened = useRef(new Set<string>());
  useEffect(() => {
    const ids = opened.current;
    return () => {
      for (const id of ids) settle(id, { kind: 'cancelled' });
      ids.clear();
    };
  }, []);
  return useCallback(<K extends SheetRoute>(route: K, input: SheetInput<K>) => {
    const { id, result } = openSheetWithId(route, input);
    opened.current.add(id);
    return result.finally(() => opened.current.delete(id));
  }, []);
}

export interface SheetRequest<K extends SheetRoute> {
  /** Undefined when the request is unknown, for example after a process restart. */
  input: SheetInput<K> | undefined;
  missing: boolean;
  /** Hands the caller its value and dismisses the sheet. Later calls are ignored. */
  resolve: (value: SheetAnswer<K>) => void;
}

export function useSheetRequest<K extends SheetRoute>(): SheetRequest<K> {
  const { request } = useLocalSearchParams<{ request?: string }>();
  // Read once per request so the input outlives the entry that resolving removes.
  const held = useMemo(() => (request ? pending.get(request) : undefined), [request]);
  const missing = !held;

  useEffect(() => {
    if (missing) goBack();
  }, [missing]);

  useEffect(() => {
    if (!request) return undefined;
    return () => {
      settle(request, { kind: 'cancelled' });
    };
  }, [request]);

  const resolve = useCallback(
    (value: SheetAnswer<K>) => {
      if (request && settle(request, { kind: 'selected', value })) goBack();
    },
    [request]
  );

  return { input: held?.input as SheetInput<K> | undefined, missing, resolve };
}
