// The Library's Sources table: one row a place rides come from, built from the library's totals by
// source, the athlete's profile and where the Garmin connector stands. Pure, so a test drives it
// without a browser.

import type { ParseKeys } from 'i18next';

import type {
  FfiLibrarySourceEntry,
  FfiLibraryStatus,
  FfiLinkGarminAnswer,
  FfiSourceKind,
  FfiSyncErrorReason,
  Methods,
} from './schema';

/** The sources in the order the table lists them. */
export const SOURCE_IDS: readonly FfiSourceKind[] = [
  'intervals',
  'garmin',
  'files',
  'phone',
  'healthConnect',
  'appleHealth',
];

/** The page's name for each source. */
export const SOURCE_NAMES: Record<FfiSourceKind, ParseKeys> = {
  intervals: 'connectPage.sourcesTable.names.intervals',
  garmin: 'connectPage.sourcesTable.names.garmin',
  files: 'connectPage.sourcesTable.names.file',
  phone: 'connectPage.sourcesTable.names.recording',
  healthConnect: 'connectPage.sourcesTable.names.healthConnect',
  appleHealth: 'connectPage.sourcesTable.names.appleHealth',
};

/** The sources that are an account, so they have a row whether or not they hold activities. */
const ACCOUNT_SOURCES: ReadonlySet<FfiSourceKind> = new Set(['intervals', 'garmin']);

/**
 * What a row says about its own source: that it was removed or its access is
 * still to be given, else its run while it runs or waits, else the reason its
 * last run failed, else the connector's word (Garmin) or that it is connected.
 * Imported files and phone recordings have no run, so they only say their
 * rides were imported.
 */
export type SourceState =
  | { kind: 'removed' }
  | { kind: 'accessNeeded' }
  | { kind: 'running' }
  | { kind: 'paused'; resumesAtMs: number }
  | { kind: 'reason'; reason: FfiSyncErrorReason }
  | { kind: 'connector'; status: string }
  | { kind: 'connected' }
  | { kind: 'imported' };

/** One row of the table. `state` is null for an account source the phone has nothing on yet. */
export type SourceRow = {
  id: FfiSourceKind;
  state: SourceState | null;
  account: string | null;
  activities: number;
  /** The start of the newest activity from the source, in epoch seconds. */
  newest: number | null;
};

/** The kinds that hold rides handed to the library, with no run of their own. */
const IMPORTED_SOURCES: ReadonlySet<FfiSourceKind> = new Set(['files', 'phone']);

function sourceState(
  id: FfiSourceKind,
  entry: FfiLibrarySourceEntry | undefined,
  garminStatus: string | undefined
): SourceState | null {
  const account = ACCOUNT_SOURCES.has(id);
  if (!account) {
    if (IMPORTED_SOURCES.has(id) || !entry) return { kind: 'imported' };
    if (!entry.enabled) return { kind: 'removed' };
    if (entry.needsAccess) return { kind: 'accessNeeded' };
  }
  const live = entry?.enabled ? entry : undefined;
  if (live?.run === 'running') return { kind: 'running' };
  if (live && typeof live.run === 'object') {
    return { kind: 'paused', resumesAtMs: live.run.paused.resumesAtMs };
  }
  if (live?.lastErrorReason) return { kind: 'reason', reason: live.lastErrorReason };
  if (id === 'garmin') return garminStatus ? { kind: 'connector', status: garminStatus } : null;
  return live ? { kind: 'connected' } : null;
}

/**
 * The table's rows: the engine's sources in the order it answers them, then a
 * kind that holds rides and has no source, then the account sources not
 * connected, which are offered whether or not they hold rides.
 */
export function sourceRows(reads: {
  library: Pick<FfiLibraryStatus, 'bySource' | 'sources'> | undefined;
  garmin: FfiLinkGarminAnswer | undefined;
  profile: Methods['settings.profile']['result'] | undefined;
}): SourceRow[] {
  const totals = new Map((reads.library?.bySource ?? []).map((row) => [row.source, row]));
  const entries = new Map((reads.library?.sources ?? []).map((entry) => [entry.kind, entry]));
  const listed = [...entries.values()]
    .filter((entry) => entry.enabled || !ACCOUNT_SOURCES.has(entry.kind))
    .map((entry) => entry.kind);
  const unlisted = SOURCE_IDS.filter(
    (id) => !entries.has(id) && !ACCOUNT_SOURCES.has(id) && (totals.get(id)?.activities ?? 0) > 0
  );
  const offered = SOURCE_IDS.filter((id) => ACCOUNT_SOURCES.has(id) && !listed.includes(id));
  return [...listed, ...unlisted, ...offered].map((id) => {
    const total = totals.get(id);
    const activities = total?.activities ?? 0;
    return {
      id,
      state: sourceState(id, entries.get(id), reads.garmin?.status),
      account:
        id === 'garmin'
          ? (reads.garmin?.account ?? null)
          : id === 'intervals'
            ? (reads.profile?.name ?? null)
            : null,
      activities,
      newest: activities > 0 ? (total?.lastStart ?? null) : null,
    };
  });
}

/** The address of the Sources section with a row's panel open, or with none open. */
export const sourceHref = (id: string | null): string =>
  id ? `#/library/sources?selected=${id}` : '#/library/sources';

/** The panel an address opens: a known source, else none. */
export function selectedSource(
  query: readonly (readonly [string, string])[]
): FfiSourceKind | null {
  const named = query.find(([name]) => name === 'selected')?.[1];
  return SOURCE_IDS.find((id) => id === named) ?? null;
}
