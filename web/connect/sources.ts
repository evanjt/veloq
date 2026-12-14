// The Library's Sources table: one row a place rides come from, built from the library's totals by
// source, the athlete's profile and where the Garmin connector stands. Pure, so a test drives it
// without a browser.

import type { ParseKeys } from 'i18next';

import type {
  FfiLibrarySource,
  FfiLibrarySourceEntry,
  FfiLibraryStatus,
  FfiLinkGarminAnswer,
  FfiSyncErrorReason,
  Methods,
} from './schema';

/** The sources in the order the table lists them. */
export const SOURCE_IDS: readonly FfiLibrarySource[] = ['intervals', 'garmin', 'file', 'recording'];

/** The page's name for each source. */
export const SOURCE_NAMES: Record<FfiLibrarySource, ParseKeys> = {
  intervals: 'connectPage.sourcesTable.names.intervals',
  garmin: 'connectPage.sourcesTable.names.garmin',
  file: 'connectPage.sourcesTable.names.file',
  recording: 'connectPage.sourcesTable.names.recording',
};

/** The sources that are an account, so they have a row whether or not they hold activities. */
const ACCOUNT_SOURCES: ReadonlySet<FfiLibrarySource> = new Set(['intervals', 'garmin']);

/**
 * What a row says about its own source: its run while it runs or waits, else the reason its last
 * run failed, else the connector's word (Garmin) or that it is connected (intervals.icu). A files
 * or recording row has no run, so it only says it was imported.
 */
export type SourceState =
  | { kind: 'running' }
  | { kind: 'paused'; resumesAtMs: number }
  | { kind: 'reason'; reason: FfiSyncErrorReason }
  | { kind: 'connector'; status: string }
  | { kind: 'connected' }
  | { kind: 'imported' };

/** One row of the table. `state` is null for an account source the phone has nothing on yet. */
export type SourceRow = {
  id: FfiLibrarySource;
  state: SourceState | null;
  account: string | null;
  activities: number;
  /** The start of the newest activity from the source, in epoch seconds. */
  newest: number | null;
};

/** The engine's source kind behind each account row. */
const ENTRY_KINDS: Partial<Record<FfiLibrarySource, FfiLibrarySourceEntry['kind']>> = {
  intervals: 'intervals',
  garmin: 'garmin',
};

function sourceState(
  id: FfiLibrarySource,
  entry: FfiLibrarySourceEntry | undefined,
  garminStatus: string | undefined
): SourceState | null {
  if (!ACCOUNT_SOURCES.has(id)) return { kind: 'imported' };
  const live = entry?.enabled ? entry : undefined;
  if (live?.run === 'running') return { kind: 'running' };
  if (live && typeof live.run === 'object') {
    return { kind: 'paused', resumesAtMs: live.run.paused.resumesAtMs };
  }
  if (live?.lastErrorReason) return { kind: 'reason', reason: live.lastErrorReason };
  if (id === 'garmin') return garminStatus ? { kind: 'connector', status: garminStatus } : null;
  return live ? { kind: 'connected' } : null;
}

export function sourceRows(reads: {
  library: Pick<FfiLibraryStatus, 'bySource' | 'sources'> | undefined;
  garmin: FfiLinkGarminAnswer | undefined;
  profile: Methods['settings.profile']['result'] | undefined;
}): SourceRow[] {
  const totals = new Map((reads.library?.bySource ?? []).map((row) => [row.source, row]));
  const entries = new Map((reads.library?.sources ?? []).map((entry) => [entry.kind, entry]));
  const rows: SourceRow[] = [];
  for (const id of SOURCE_IDS) {
    const total = totals.get(id);
    const activities = total?.activities ?? 0;
    if (activities === 0 && !ACCOUNT_SOURCES.has(id)) continue;
    const kind = ENTRY_KINDS[id];
    rows.push({
      id,
      state: sourceState(id, kind ? entries.get(kind) : undefined, reads.garmin?.status),
      account:
        id === 'garmin'
          ? (reads.garmin?.account ?? null)
          : id === 'intervals'
            ? (reads.profile?.name ?? null)
            : null,
      activities,
      newest: activities > 0 ? (total?.lastStart ?? null) : null,
    });
  }
  return rows;
}

/** The address of the Sources section with a row's panel open, or with none open. */
export const sourceHref = (id: string | null): string =>
  id ? `#/library/sources?selected=${id}` : '#/library/sources';

/** The panel an address opens: a known source, else none. */
export function selectedSource(
  query: readonly (readonly [string, string])[]
): FfiLibrarySource | null {
  const named = query.find(([name]) => name === 'selected')?.[1];
  return SOURCE_IDS.find((id) => id === named) ?? null;
}
