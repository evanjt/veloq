import { useCallback, useEffect, useMemo, useRef } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { routeFromData } from './entryRoutes';

import type { ChartTable } from '@/shared/charts/chartSummary';

import type { ExplainerInput, ExportSheetInput, LayoutSheetInput } from './sheetInputs';
import { goBack } from './navigation';

/** The picked strength file the import sheet reads. */
export interface StrengthImportSheetInput {
  fileName: string;
  data: ArrayBuffer;
}

/** Whether a lift is live, which the watch sheet's plan cell reads against. */
export interface StrengthWatchSheetInput {
  lift: boolean;
}

/** The day shown as chosen and the first and last day that may be picked, all `YYYY-MM-DD`. */
export interface PickDateSheetInput {
  title: string;
  chosen: string;
  first: string;
  last: string;
}

export type SheetResult<R> = { kind: 'selected'; value: R } | { kind: 'cancelled' };

/**
 * Every sheet route that is opened with a request: its input, and the value it answers with.
 * `never` is a sheet that only displays. A route absent here cannot be opened through `openSheet`.
 * The routes a feature owns are declared by that feature, in the `index.ts` of the feature, which merges
 * into this interface; the ones that remain here take shared types only.
 */
export interface SheetContracts {
  'sheets/chart-data': { input: ChartTable; result: never };
  'sheets/crash-log': { input: null; result: never };
  'sheets/edit-layout': { input: LayoutSheetInput; result: true };
  'sheets/explainer': { input: ExplainerInput; result: never };
  'sheets/export': { input: ExportSheetInput; result: never };
  'sheets/history-range': { input: Record<string, never>; result: never };
  'sheets/home-privacy': { input: null; result: never };
  'sheets/insight-debug': { input: undefined; result: never };
  'sheets/intervals-adds': { input: null; result: never };
  'sheets/pick-date': { input: PickDateSheetInput; result: string };
  'sheets/remote-link': { input: Record<string, never>; result: never };
  'sheets/strength-import': { input: StrengthImportSheetInput; result: true };
  'sheets/strength-watch': { input: StrengthWatchSheetInput; result: never };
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
