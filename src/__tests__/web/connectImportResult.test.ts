/**
 * Scenario: the import centre's result reads the phone's counts and pages of entries.
 * Expected behaviour: the outcome counts come from the phone's result, entries sort by start or
 * name within the pages read with those without a start last, Copy failures reads every page of
 * every reason, and the phone's no-room refusal parses to the bytes free.
 */

import {
  DEFAULT_RESULT_SORT,
  RESULT_PAGE_MAX,
  failuresText,
  nextResultSort,
  noRoomFree,
  outcomeCounts,
  reasonKey,
  sortedEntries,
  type RefusalReason,
  type ResultEntry,
} from '../../../web/connect/importResult';
import type { Methods } from '../../../web/connect/schema';

type Result = NonNullable<Methods['import.result']['result']['result']>;

const entry = (index: number, name: string, start: number | null): ResultEntry => ({
  index,
  name,
  rideId: start === null ? null : `i${index}`,
  start,
  reason: null,
  detail: null,
  rivals: [],
});

describe('outcomeCounts', () => {
  it('reads each outcome from the result', () => {
    const result = {
      stored: 700,
      possibleDuplicates: 2,
      linked: 20,
      held: 5,
      failed: 403,
    } as Result;
    expect(outcomeCounts(result)).toEqual({
      stored: 700,
      possibleDuplicate: 2,
      linked: 20,
      held: 5,
      failed: 403,
    });
  });
});

describe('sortedEntries', () => {
  const entries = [
    entry(0, 'Canal loop', 300),
    entry(1, 'Aqueduct ride', 100),
    entry(2, 'No start', null),
    entry(3, 'Hill repeats', 200),
  ];
  const names = (sort: Parameters<typeof sortedEntries>[1]) =>
    sortedEntries(entries, sort).map((e) => e.name);

  it('puts an entry with no start last under the start order, either way', () => {
    expect(names({ key: 'date', dir: 'asc' })).toEqual([
      'Aqueduct ride',
      'Hill repeats',
      'Canal loop',
      'No start',
    ]);
    expect(names(DEFAULT_RESULT_SORT)).toEqual([
      'Canal loop',
      'Hill repeats',
      'Aqueduct ride',
      'No start',
    ]);
  });

  it('sorts by name and keeps equal names in the order they came', () => {
    expect(names({ key: 'name', dir: 'asc' })[0]).toBe('Aqueduct ride');
    const twins = [entry(5, 'Same', 1), entry(4, 'Same', 2)];
    expect(sortedEntries(twins, { key: 'name', dir: 'desc' }).map((e) => e.index)).toEqual([5, 4]);
  });

  it('turns the same column over and starts another ascending', () => {
    expect(nextResultSort(DEFAULT_RESULT_SORT, 'date')).toEqual({ key: 'date', dir: 'asc' });
    expect(nextResultSort(DEFAULT_RESULT_SORT, 'name')).toEqual({ key: 'name', dir: 'asc' });
  });
});

describe('failuresText', () => {
  const groups = [
    { reason: 'didNotDecode' as const, count: RESULT_PAGE_MAX + 1, names: [] },
    { reason: null, count: 2, names: [] },
  ];
  const label = (reason: RefusalReason) => reasonKey(reason);

  it('reads every page of every reason, so the files past the first page are copied', async () => {
    const read = jest.fn(async (reason: RefusalReason, offset: number, limit: number) => {
      const total = reason === null ? 2 : RESULT_PAGE_MAX + 1;
      const count = Math.min(limit, total - offset);
      return Array.from({ length: count }, (_, at) =>
        entry(offset + at, `${reason ?? ''}#${offset + at}`, null)
      );
    });
    const lines = (await failuresText(groups, read, label)).split('\n');
    expect(lines[0]).toBe(`importReasons.didNotDecode\t${RESULT_PAGE_MAX + 1}`);
    expect(lines).toContain('connectPage.import.refusalNoReason\t2');
    expect(lines).toHaveLength(2 + RESULT_PAGE_MAX + 1 + 2);
    expect(lines).toContain(`\tdidNotDecode#${RESULT_PAGE_MAX}`);
    expect(lines).toContain('\t#1');
    expect(read).toHaveBeenCalledWith('didNotDecode', RESULT_PAGE_MAX, RESULT_PAGE_MAX);
    expect(read).toHaveBeenCalledWith(null, 0, RESULT_PAGE_MAX);
  });

  it('copies nothing when nothing failed', async () => {
    expect(await failuresText([], jest.fn(), label)).toBe('');
  });
});

describe('noRoomFree', () => {
  it('reads the bytes free from the refusal and nothing from another error', () => {
    expect(noRoomFree('no room on the phone: 150000000 bytes free')).toBe(150_000_000);
    expect(noRoomFree('the phone went away')).toBeNull();
    expect(noRoomFree(null)).toBeNull();
  });
});
