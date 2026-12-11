// The Library's Sources table: one row a place rides come from, built from the library's totals by
// source, the athlete's profile and where the Garmin connector stands. Pure, so a test drives it
// without a browser.

import type { ParseKeys } from 'i18next';

import type { FfiLibrarySource, FfiLibraryStatus, FfiLinkGarminAnswer, Methods } from './schema';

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

/** One row of the table. `state` is the connector's word for an account and null for the rest. */
export type SourceRow = {
  id: FfiLibrarySource;
  state: string | null;
  account: string | null;
  activities: number;
  /** The start of the newest activity from the source, in epoch seconds. */
  newest: number | null;
};

export function sourceRows(reads: {
  library: Pick<FfiLibraryStatus, 'bySource'> | undefined;
  garmin: FfiLinkGarminAnswer | undefined;
  profile: Methods['settings.profile']['result'] | undefined;
}): SourceRow[] {
  const totals = new Map((reads.library?.bySource ?? []).map((row) => [row.source, row]));
  const rows: SourceRow[] = [];
  for (const id of SOURCE_IDS) {
    const total = totals.get(id);
    const activities = total?.activities ?? 0;
    if (activities === 0 && !ACCOUNT_SOURCES.has(id)) continue;
    rows.push({
      id,
      state: id === 'garmin' ? (reads.garmin?.status ?? null) : null,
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
