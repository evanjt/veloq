// Which activities of the list need attention: the last download met a fault, or the source
// serves the activity as a stub. The mark's tooltip is the engine's own message where it has
// one.

import type { ParseKeys } from 'i18next';

import type { FfiActivitySyncFailure, FfiStubVerdict } from './schema';

/** What a row carries for the mark: the fault of its last download and the stub verdict. */
export type Marked = { syncFailure?: FfiActivitySyncFailure | null; stub?: FfiStubVerdict };

const STUB_REASON: Record<Exclude<FfiStubVerdict, 'notStub'>, ParseKeys> = {
  garminUpdatable: 'connectPage.attention.stubGarmin',
  noKey: 'connectPage.attention.stubNoKey',
  otherSource: 'connectPage.attention.stubOtherSource',
};

/** What a row's mark says: the engine's message for a fault, else the stub's reason; null for a clean row. */
export function attentionOf(row: Marked, t: (key: ParseKeys) => string): string | null {
  if (row.syncFailure) return row.syncFailure.message;
  if (row.stub && row.stub !== 'notStub') return t(STUB_REASON[row.stub]);
  return null;
}

/** Whether the row needs attention. */
export function needsAttention(row: Marked): boolean {
  return Boolean(row.syncFailure) || (row.stub !== undefined && row.stub !== 'notStub');
}

/** The rows of `ids` that are in `rows` and still need attention, in the order of `ids`. */
export function stillNeeding(rows: readonly (Marked & { id: string })[], ids: readonly string[]) {
  const needing = new Set(rows.filter(needsAttention).map((row) => row.id));
  return ids.filter((id) => needing.has(id));
}
