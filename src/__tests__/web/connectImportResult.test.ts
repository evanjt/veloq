/**
 * Scenario: the phone stopped an import as unreadable and answered `import.status` with no rows.
 * Expected behaviour: the result rows are empty, and the counts read zero, instead of throwing.
 */

import { outcomeCounts, resultRows } from '../../../web/connect/importResult';
import type { Methods } from '../../../web/connect/schema';

type Status = Methods['import.status']['result'];

const stopped = {
  state: 'stopped',
  stopped: 'unreadable',
  detail: null,
  seen: 0,
  stored: 0,
  alreadyStored: 0,
  failed: 0,
  otherFormat: 0,
  skipped: 0,
  ambiguous: 0,
  current: null,
  failures: [],
  storedKeys: [],
  ambiguousKeys: [],
} as unknown as Status;

describe('resultRows', () => {
  it('reads a stopped import that carries no rows as an empty list', () => {
    const rows = resultRows(stopped);
    expect(rows).toEqual([]);
    expect(outcomeCounts(rows).all).toBe(0);
  });

  it('reads a stopped import that carries neither rows nor failures as an empty list', () => {
    expect(resultRows({ ...stopped, failures: undefined } as unknown as Status)).toEqual([]);
  });
});
