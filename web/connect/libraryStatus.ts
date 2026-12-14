// The Library's Status section reads: where a year's row leads, and the page's words for the
// phone's sync steps, job names, run outcomes and failure reasons. Pure, so a test drives it
// without a browser. Every figure on the page is one the phone answered; this file only names.

import type { ParseKeys } from 'i18next';

import type { FfiLibraryRow, FfiLibrarySource, FfiSyncErrorReason } from './schema';

/** The Activities list narrowed to the whole of one calendar year. */
export const yearHref = (year: number): string => {
  const y = String(year).padStart(4, '0');
  return `#/activities?from=${y}-01-01&to=${y}-12-31`;
};

/** The cell of the table by year and source: the phone's row for that pair, if it has one. */
export const libraryCell = (
  rows: readonly FfiLibraryRow[],
  year: number,
  source: FfiLibrarySource
): FfiLibraryRow | undefined => rows.find((row) => row.year === year && row.source === source);

const REASONS: Readonly<Record<FfiSyncErrorReason, ParseKeys>> = {
  unauthorized: 'emptyState.syncError.reason.unauthorized',
  rateLimited: 'emptyState.syncError.reason.rateLimited',
  server: 'emptyState.syncError.reason.server',
  network: 'emptyState.syncError.reason.network',
  storage: 'emptyState.syncError.reason.storage',
  notConfigured: 'emptyState.syncError.reason.notConfigured',
  internal: 'emptyState.syncError.reason.internal',
  engineClosed: 'emptyState.syncError.reason.engineClosed',
  storageFull: 'emptyState.syncError.reason.storageFull',
  permissionWithdrawn: 'emptyState.syncError.reason.permissionWithdrawn',
};

/** The page's line for a failure's reason; a reason it has no line for is the generic one. */
export const reasonKey = (reason: FfiSyncErrorReason): ParseKeys =>
  REASONS[reason] ?? 'emptyState.syncError.reason.internal';

const STEPS = new Set([
  'athlete',
  'sportSettings',
  'wellness',
  'census',
  'activities',
  'curves',
  'intervalBodies',
  'remainingActivities',
  'firstActivities',
  'recordActivities',
  'calendar',
]);
const JOBS = new Set([
  'detection',
  'elevationBackfill',
  'streamBackfill',
  'cutover',
  'passRecount',
  'libraryCheck',
  'partRepair',
]);
const OUTCOMES = new Set(['complete', 'partial', 'failed', 'paused', 'stopped', 'deferred']);
const HOLDS = new Set(['upstream', 'pool', 'budget']);

const named = (group: string, known: ReadonlySet<string>, id: string): ParseKeys | null =>
  known.has(id) ? (`connectPage.libraryStatus.${group}.${id}` as ParseKeys) : null;

/** The page's words for each; null when the phone names one the page has no words for. */
export const stepKey = (step: string) => named('step', STEPS, step);
export const jobKey = (job: string) => named('job', JOBS, job);
export const outcomeKey = (outcome: string) => named('outcome', OUTCOMES, outcome);
export const holdKey = (cause: string) => named('hold', HOLDS, cause);
