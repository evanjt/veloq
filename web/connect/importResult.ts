// What one finished import made of its files, as the rows of the import centre's result table:
// each activity it stored, each stored beside a possible duplicate, and each file it could not
// read with the phone's reason. The phone answers every stored row with its name, start and sport
// in `import.status`, so the table sorts without a read per row. Pure, so a test drives it with an
// answer and no page.

import type { Methods } from './schema';

type ImportStatus = Methods['import.status']['result'];

export type ImportOutcome = 'stored' | 'duplicate' | 'failed';

export type ResultRow =
  | { outcome: 'stored' | 'duplicate'; id: string; name: string; date: number; sportType: string }
  | { outcome: 'failed'; name: string; reason: string };

/** The outcomes the table filters by, `all` first. */
export const RESULT_FILTERS = ['all', 'stored', 'duplicate', 'failed'] as const;
export type ResultFilter = (typeof RESULT_FILTERS)[number];

/**
 * The table's rows: the stored activities as the phone lists them, then the failures. An import the
 * phone stopped before it walked anything answers with neither list, which reads as no rows.
 */
export function resultRows(status: Partial<Pick<ImportStatus, 'rows' | 'failures'>>): ResultRow[] {
  return [
    ...(status.rows ?? []).map((row): ResultRow => ({
      outcome: row.outcome === 'duplicate' ? 'duplicate' : 'stored',
      id: row.key,
      name: row.name,
      date: row.date,
      sportType: row.sportType,
    })),
    ...(status.failures ?? []).map((failure): ResultRow => ({
      outcome: 'failed',
      name: failure.name,
      reason: failure.reason,
    })),
  ];
}

/** The rows `filter` keeps. */
export const rowsShown = (rows: readonly ResultRow[], filter: ResultFilter): ResultRow[] =>
  filter === 'all' ? [...rows] : rows.filter((row) => row.outcome === filter);

/** How many rows each filter keeps, `all` included. */
export const outcomeCounts = (rows: readonly ResultRow[]): Record<ResultFilter, number> => ({
  all: rows.length,
  stored: rowsShown(rows, 'stored').length,
  duplicate: rowsShown(rows, 'duplicate').length,
  failed: rowsShown(rows, 'failed').length,
});

/** The columns the table sorts by. */
export type ResultSortKey = 'date' | 'name' | 'outcome';
export type ResultSort = { key: ResultSortKey; dir: 'asc' | 'desc' };

/** The order the phone answers the rows in. */
export const DEFAULT_RESULT_SORT: ResultSort = { key: 'date', dir: 'desc' };

/** The sort after a click on a column: the same column turns over, another starts ascending. */
export const nextResultSort = (current: ResultSort, key: ResultSortKey): ResultSort =>
  current.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' };

const OUTCOME_RANK: Record<ImportOutcome, number> = { stored: 0, duplicate: 1, failed: 2 };

/**
 * The rows ordered by `sort`. A failure has no start, so it comes last under the start order in
 * either direction, and equal rows keep the order they had.
 */
export function sortedRows(rows: readonly ResultRow[], sort: ResultSort): ResultRow[] {
  const sign = sort.dir === 'asc' ? 1 : -1;
  const compare = (a: ResultRow, b: ResultRow): number => {
    if (sort.key === 'outcome') return sign * (OUTCOME_RANK[a.outcome] - OUTCOME_RANK[b.outcome]);
    if (sort.key === 'name') return sign * a.name.localeCompare(b.name);
    if (a.outcome === 'failed' || b.outcome === 'failed') {
      return Number(a.outcome === 'failed') - Number(b.outcome === 'failed');
    }
    return sign * (a.date - b.date);
  };
  return rows
    .map((row, at) => ({ row, at }))
    .sort((a, b) => compare(a.row, b.row) || a.at - b.at)
    .map(({ row }) => row);
}

/** What Copy failures puts on the clipboard: one file a line, its name and the reason, by a tab. */
export const failuresText = (status: ImportStatus): string =>
  status.failures.map((failure) => `${failure.name}\t${failure.reason}`).join('\n');

/**
 * The bytes free on the phone when it refused an import for lack of room, or null when the error
 * is any other. The phone words the refusal as `no room on the phone: N bytes free`.
 */
export function noRoomFree(error: string | null): number | null {
  const found = /no room on the phone: (\d+) bytes free/.exec(error ?? '');
  return found ? Number(found[1]) : null;
}
