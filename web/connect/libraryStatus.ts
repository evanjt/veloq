// The Library's Status section reads: where a year's row leads, and the page's words for the
// phone's sync steps, job names, run outcomes and failure reasons. Pure, so a test drives it
// without a browser. Every figure on the page is one the phone answered; this file only names.

import type { ParseKeys, TFunction } from 'i18next';

import { jobTitleKey } from '@/shared/format/jobTitles';

import { groupedNumber, localDateTime } from './format';
import type {
  FfiControlReason,
  FfiDailyLimit,
  FfiJobControl,
  FfiJobControlState,
  FfiJobGroup,
  FfiJobState,
  FfiLibraryRow,
  FfiSourceKind,
  FfiSyncErrorReason,
  Methods,
} from './schema';

/** The Activities list narrowed to the whole of one calendar year. */
export const yearHref = (year: number): string => {
  const y = String(year).padStart(4, '0');
  return `#/activities?from=${y}-01-01&to=${y}-12-31`;
};

/** The cell of the table by year and source: the phone's row for that pair, if it has one. */
export const libraryCell = (
  rows: readonly FfiLibraryRow[],
  year: number,
  source: FfiSourceKind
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

/**
 * A failure's line in the page's words, naming the source it failed on. Every
 * failure line on the page reads it.
 */
export const reasonLine = (t: TFunction, reason: FfiSyncErrorReason, source: string): string =>
  t(reasonKey(reason), { source });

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
const OUTCOMES = new Set(['complete', 'partial', 'failed', 'paused', 'stopped', 'deferred']);
const HOLDS = new Set(['upstream', 'pool', 'budget']);

const named = (group: string, known: ReadonlySet<string>, id: string): ParseKeys | null =>
  known.has(id) ? (`connectPage.libraryStatus.${group}.${id}` as ParseKeys) : null;

/** The page's words for each; null when the phone names one the page has no words for. */
export const stepKey = (step: string) => named('step', STEPS, step);
export const outcomeKey = (outcome: string) => named('outcome', OUTCOMES, outcome);
export const holdKey = (cause: string) => named('hold', HOLDS, cause);

export type JobRow = Methods['status.jobsList']['result']['rows'][number];

/** The title of a job in the phone's words; a job this build has no words for reads as a generic one. */
export const jobTitle = (job: string): ParseKeys => jobTitleKey(job);

const STATES: Readonly<Record<FfiJobState, ParseKeys>> = {
  running: 'backgroundJobs.row.running',
  waiting: 'backgroundJobs.row.waiting',
  paused: 'backgroundJobs.row.paused',
  done: 'backgroundJobs.row.done',
  failed: 'backgroundJobs.row.failed',
  held: 'backgroundJobs.row.held',
  idle: 'backgroundJobs.row.idle',
};

/** The phone's word for a job's state; a state this build does not know reads as not running. */
export const stateKey = (state: string): ParseKeys =>
  Object.hasOwn(STATES, state) ? STATES[state as FfiJobState] : STATES.idle;

const GROUPS: Readonly<Record<FfiJobGroup, ParseKeys>> = {
  syncAndDownloads: 'backgroundJobs.group.syncAndDownloads',
  sectionsAndRoutes: 'backgroundJobs.group.sectionsAndRoutes',
  libraryUpkeep: 'backgroundJobs.group.libraryUpkeep',
  maps: 'backgroundJobs.group.maps',
  backupsAndExports: 'backgroundJobs.group.backupsAndExports',
};

/** The heading of a group of jobs; null for a group this build has no words for. */
export const groupKey = (group: string): ParseKeys | null =>
  Object.hasOwn(GROUPS, group) ? GROUPS[group as FfiJobGroup] : null;

/** The rows in the order the engine gave them, split into runs of one group. */
export function jobGroups(rows: readonly JobRow[]): { group: string; rows: JobRow[] }[] {
  const groups: { group: string; rows: JobRow[] }[] = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last?.group === row.group) last.rows.push(row);
    else groups.push({ group: row.group, rows: [row] });
  }
  return groups;
}

/** The line saying what a resting job waits on, null when it waits on nothing. */
export function waitLine(
  t: TFunction,
  row: JobRow,
  dailyLimit: FfiDailyLimit | null | undefined
): string | null {
  const wait = row.waitsOn;
  if (typeof wait === 'object') {
    return t('backgroundJobs.row.waitJob', { job: t(jobTitleKey(wait.anotherJob.job)) });
  }
  switch (wait) {
    case 'network':
      return t('backgroundJobs.row.waitNetwork');
    case 'dailyShare': {
      const time = localDateTime(row.untilMs ?? dailyLimit?.resetsAtMs);
      return time === null
        ? t('backgroundJobs.row.waitDailyShareNoTime')
        : t('backgroundJobs.row.waitDailyShare', { time });
    }
    case 'upstream': {
      const time = localDateTime(row.untilMs);
      return time === null
        ? t('backgroundJobs.row.waitUpstreamNoTime')
        : t('backgroundJobs.heldByUpstream', { time });
    }
    case 'sharedPool': {
      const time = localDateTime(row.untilMs);
      return time === null
        ? t('backgroundJobs.row.waitPoolNoTime')
        : t('backgroundJobs.heldForPool', { time });
    }
    case 'athlete':
      return t('backgroundJobs.row.waitAthlete');
    case 'nextLaunch':
      return t('backgroundJobs.row.waitNextLaunch');
    case 'nextTrigger':
      return t('backgroundJobs.row.waitNextTrigger');
    default:
      return null;
  }
}

/** The page's counts of a run, each in the column word the table already uses. */
const RUN_COUNTS = ['handled', 'added', 'changed', 'retired', 'failed'] as const;

/**
 * A job's last run in one line: when it finished, how it ended unless it completed, and each
 * count the job measures that is above nought. Null before the first run.
 */
export function lastRunLine(t: TFunction, row: JobRow): string | null {
  const run = row.lastRun;
  if (!run) return null;
  const parts: string[] = [localDateTime(run.finishedAt) ?? ''];
  const outcome = run.outcome === 'complete' ? null : outcomeKey(run.outcome);
  if (outcome) parts.push(t(outcome));
  for (const count of RUN_COUNTS) {
    if (row.units[count] !== null && run[count] > 0) {
      const word = t(`connectPage.libraryStatus.columns.${count}` as ParseKeys);
      parts.push(`${word} ${groupedNumber(run[count])}`);
    }
  }
  return parts.filter(Boolean).join(' · ');
}

/**
 * The controls a linked page draws, in the phone's order. `openSource` opens a page on the phone,
 * so it is not one.
 */
const CONTROL_ORDER: readonly FfiJobControl[] = [
  'pause',
  'resume',
  'runNow',
  'cancelRun',
  'catchUpFaster',
  'retryFailed',
];

/** The controls of a row the page draws, as the engine lists them and in the phone's order. */
export function listedControls(row: JobRow): FfiJobControlState[] {
  return CONTROL_ORDER.flatMap((control) => {
    const state = row.controls.find((candidate) => candidate.control === control);
    return state ? [state] : [];
  });
}

/** The page's label for a control. */
export const controlLabelKey = (control: FfiJobControl): ParseKeys =>
  `backgroundJobs.controls.${control}` as ParseKeys;

/** The line saying why a control cannot be taken, in the phone's words for the reason. */
export function controlReasonLine(t: TFunction, reason: FfiControlReason | null): string {
  if (reason === null) return t('backgroundJobs.controls.reason.notOffered');
  if (typeof reason === 'object') {
    return t('backgroundJobs.controls.reason.heldUntil', {
      time: localDateTime(reason.heldUntil.untilMs) ?? '',
    });
  }
  return t(`backgroundJobs.controls.reason.${reason}` as ParseKeys);
}

/** Cancelling these throws a run's work away, so the page asks first, and the message says what is lost. */
const DISCARDING_CANCEL: Readonly<Record<string, ParseKeys>> = {
  detection: 'backgroundJobs.controls.confirm.detection',
  backup: 'backgroundJobs.controls.confirm.backup',
};

/** What a control must be confirmed with, null for one that is sent at once. */
export const confirmKey = (job: string, control: FfiJobControl): ParseKeys | null =>
  control === 'cancelRun' && Object.hasOwn(DISCARDING_CANCEL, job)
    ? (DISCARDING_CANCEL[job] ?? null)
    : null;

/** What detection still owes, or null while the list has no detection row. */
export const detectionOwed = (rows: readonly JobRow[]): number | null =>
  rows.find((row) => row.job === 'detection')?.owed ?? null;

const HOLD_OF_WAIT: Partial<Record<string, 'upstream' | 'pool' | 'budget'>> = {
  upstream: 'upstream',
  sharedPool: 'pool',
  dailyShare: 'budget',
};

/**
 * Who holds the downloads and until when, read off the elevation and stream rows: the latest end
 * among the rows that wait on a refusal, the shared pool or the day's share. Null when none does.
 */
export function downloadsHold(
  rows: readonly JobRow[]
): { untilMs: number; cause: 'upstream' | 'pool' | 'budget' } | null {
  let hold: { untilMs: number; cause: 'upstream' | 'pool' | 'budget' } | null = null;
  for (const row of rows) {
    if (row.job !== 'elevationBackfill' && row.job !== 'streamBackfill') continue;
    const cause = typeof row.waitsOn === 'string' ? HOLD_OF_WAIT[row.waitsOn] : undefined;
    if (!cause || row.untilMs == null) continue;
    const untilMs = row.untilMs;
    if (hold === null || untilMs > hold.untilMs) hold = { untilMs, cause };
  }
  return hold;
}
