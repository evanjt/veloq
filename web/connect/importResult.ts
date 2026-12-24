// What one finished import did, for the import centre's result: the outcomes the phone counts in
// `import.result`, the order the entries of one outcome are shown in, and the text Copy failures
// puts on the clipboard. The phone answers the counts and pages the entries, so nothing is
// counted or held here beyond the pages the athlete has opened. Pure, so a test drives it with an
// answer and no page.

import type { Methods } from './schema';

type Result = NonNullable<Methods['import.result']['result']['result']>;
type PageAsk = Methods['import.resultPage']['params'];

export type ResultEntry = Methods['import.resultPage']['result']['entries'][number];

/** Why the phone refused a file, null when it recorded no reason. */
export type RefusalReason = Result['failures'][number]['reason'];

/** The locale key of the sentence a refused file's reason is shown as. */
export const reasonKey = (reason: RefusalReason) =>
  reason === null ? 'connectPage.import.refusalNoReason' : (`importReasons.${reason}` as const);

/** The outcomes the phone pages, the order the filter lists them in. */
export const RESULT_FILTERS = [
  'stored',
  'possibleDuplicate',
  'linked',
  'held',
  'notActivity',
  'failed',
] as const satisfies readonly PageAsk['filter'][];
export type ResultFilter = (typeof RESULT_FILTERS)[number];

/** How many files each outcome counts, as `import.result` answers them. */
export const outcomeCounts = (result: Result): Record<ResultFilter, number> => ({
  stored: result.stored,
  possibleDuplicate: result.possibleDuplicates,
  linked: result.linked,
  held: result.held,
  notActivity: result.notActivity,
  failed: result.failed,
});

/** The columns the entries sort by. */
export type ResultSortKey = 'date' | 'name';
export type ResultSort = { key: ResultSortKey; dir: 'asc' | 'desc' };

/** The order the phone answers the stored entries in. */
export const DEFAULT_RESULT_SORT: ResultSort = { key: 'date', dir: 'desc' };

/** The sort after a click on a column: the same column turns over, another starts ascending. */
export const nextResultSort = (current: ResultSort, key: ResultSortKey): ResultSort =>
  current.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' };

/**
 * The entries ordered by `sort`. An entry with no start comes last under the start order in either
 * direction, and equal entries keep the order they had.
 */
export function sortedEntries(entries: readonly ResultEntry[], sort: ResultSort): ResultEntry[] {
  const sign = sort.dir === 'asc' ? 1 : -1;
  const compare = (a: ResultEntry, b: ResultEntry): number => {
    if (sort.key === 'name') return sign * a.name.localeCompare(b.name);
    if (a.start === null || b.start === null) {
      return Number(a.start === null) - Number(b.start === null);
    }
    return sign * (a.start - b.start);
  };
  return entries
    .map((entry, at) => ({ entry, at }))
    .sort((a, b) => compare(a.entry, b.entry) || a.at - b.at)
    .map(({ entry }) => entry);
}

/** The most entries one `import.resultPage` answers. */
export const RESULT_PAGE_MAX = 500;

/**
 * What Copy failures puts on the clipboard: each reason as `label` words it, with its count, then
 * its files one a line under it. `readFiles` reads the failed files of one reason, `limit` at a
 * time from `offset`, and the pages are read until the reason's count is reached or a page comes
 * back short.
 */
export async function failuresText(
  failures: Result['failures'],
  readFiles: (
    reason: RefusalReason,
    offset: number,
    limit: number
  ) => Promise<readonly ResultEntry[]>,
  label: (reason: RefusalReason) => string
): Promise<string> {
  const lines: string[] = [];
  for (const group of failures) {
    lines.push(`${label(group.reason)}\t${group.count}`);
    for (let offset = 0; offset < group.count;) {
      const page = await readFiles(group.reason, offset, RESULT_PAGE_MAX);
      for (const entry of page) lines.push(`\t${entry.name}`);
      if (page.length < RESULT_PAGE_MAX) break;
      offset += page.length;
    }
  }
  return lines.join('\n');
}

/**
 * The bytes free on the phone when it refused an import for lack of room, or null when the error
 * is any other. The phone words the refusal as `no room on the phone: N bytes free`.
 */
export function noRoomFree(error: string | null): number | null {
  const found = /no room on the phone: (\d+) bytes free/.exec(error ?? '');
  return found ? Number(found[1]) : null;
}
